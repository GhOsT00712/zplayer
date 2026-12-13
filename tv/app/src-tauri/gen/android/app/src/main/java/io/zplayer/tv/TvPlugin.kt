package io.zplayer.tv

import android.os.SystemClock
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties.*
import android.util.Base64
import java.io.DataInputStream
import java.net.*
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.spec.ECGenParameterSpec
import javax.crypto.*
import javax.crypto.spec.GCMParameterSpec
import javax.net.ssl.*
import org.json.JSONObject
import android.app.Activity
import android.os.Build
import android.content.pm.PackageManager
import app.tauri.annotation.*
import app.tauri.plugin.*
import kotlin.concurrent.thread

private const val LAN = "android.permission.ACCESS_LOCAL_NETWORK"

@TauriPlugin(permissions = [Permission(alias = "lan", strings = [LAN])])
class TvPlugin(private val host: Activity) : Plugin(host) {
    private val vault get() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    private val prefs = host.getSharedPreferences("account", 0)
    @Volatile private var server: ServerSocket? = null
    private var deadline = 0L

    private fun secret(): SecretKey {
        (vault.getKey("account", null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance("AES", "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder("account", PURPOSE_ENCRYPT or PURPOSE_DECRYPT)
                .setBlockModes(BLOCK_MODE_GCM).setEncryptionPaddings(ENCRYPTION_PADDING_NONE).build())
        }.generateKey()
    }

    @Command fun readCredential(call: Invoke) = work(call) {
        val saved = prefs.getString("data", null) ?: return@work emptyMap<String,String>()
        val data = Base64.decode(saved, Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, secret(), GCMParameterSpec(128, data, 0, 12))
        mapOf("value" to cipher.doFinal(data, 12, data.size-12).decodeToString())
    }

    @Command fun saveCredential(call: Invoke) = work(call) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, secret())
        val data = cipher.iv + cipher.doFinal(call.getArgs().getString("value").toByteArray())
        check(prefs.edit().putString("data", Base64.encodeToString(data, Base64.NO_WRAP)).commit())
        emptyMap<String,String>()
    }

    @Command fun clearCredential(call: Invoke) = work(call) {
        check(prefs.edit().clear().commit())
        vault.deleteEntry("account")
        emptyMap<String,String>()
    }

    @Command fun openSpotify(call: Invoke) {
        val intent = host.packageManager.getLeanbackLaunchIntentForPackage("com.spotify.tv.android")
            ?: return call.reject("Install Spotify on this TV first.")
        (host as? MainActivity)?.openingSpotify = true
        host.startActivity(intent)
        call.resolve()
    }

    private fun work(call: Invoke, block: () -> Any) {
        thread {
            try { call.resolveObject(block()) }
            catch (e: Exception) { call.reject(e.message ?: "TV operation failed.") }
        }
    }

    @Command fun startPairing(call: Invoke) {
        if (Build.VERSION.SDK_INT >= 37 && host.checkSelfPermission(LAN) != PackageManager.PERMISSION_GRANTED)
            requestPermissionForAlias("lan", call, "listenOnLan")
        else listenOnLan(call)
    }

    @PermissionCallback fun listenOnLan(call: Invoke) = work(call) {
        check(Build.VERSION.SDK_INT < 37 || host.checkSelfPermission(LAN) == PackageManager.PERMISSION_GRANTED) {
            "Allow local network access in Settings."
        }
        val ip = NetworkInterface.getNetworkInterfaces().toList().filter { it.isUp }
            .flatMap { it.inetAddresses.toList() }.firstOrNull { it is Inet4Address && it.isSiteLocalAddress }
            ?: error("Connect the TV to your home network.")
        KeyPairGenerator.getInstance("EC", "AndroidKeyStore").apply {
            initialize(KeyGenParameterSpec.Builder("pair", PURPOSE_SIGN or PURPOSE_VERIFY)
                .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                .setDigests(DIGEST_NONE, DIGEST_SHA256, DIGEST_SHA384, DIGEST_SHA512).build())
        }.generateKeyPair()
        val keys = vault
        val managers = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm())
        managers.init(keys, null)
        val tls = SSLContext.getInstance("TLS").apply { init(managers.keyManagers, null, null) }
        val socket = tls.serverSocketFactory.createServerSocket(0, 4, ip)
        deadline = SystemClock.elapsedRealtime() + 300000
        server = socket
        val pin = MessageDigest.getInstance("SHA-256").digest(keys.getCertificate("pair").encoded)
        mapOf("v" to 1, "ip" to ip.hostAddress, "port" to socket.localPort,
            "pin" to Base64.encodeToString(pin, Base64.NO_WRAP),
            "session" to call.getArgs().getString("session"), "challenge" to call.getArgs().getString("challenge"))
    }

    @Command fun receive(call: Invoke) = work(call) {
        val socket = server ?: error("Pairing cancelled.")
        val session = call.getArgs().getString("session")
        try {
            while (!socket.isClosed && SystemClock.elapsedRealtime() < deadline) {
                socket.soTimeout = (deadline - SystemClock.elapsedRealtime()).toInt().coerceAtLeast(1)
                val peer = try { socket.accept() } catch (_: SocketException) { break }
                    catch (_: SocketTimeoutException) { break }
                // Ignore stray connections without consuming the one-time code.
                try {
                    peer.use {
                        it.soTimeout = 4000
                        val data = JSONObject(DataInputStream(it.getInputStream()).readUTF())
                        if (data.getString("session") != session || socket.isClosed ||
                            SystemClock.elapsedRealtime() >= deadline) return@use
                        val client = data.getString("client")
                        val code = data.getString("code")
                        if (!client.matches(Regex("[0-9a-fA-F]{32}")) || code.isBlank()) return@use
                        it.getOutputStream().write(1)
                        return@work mapOf("client" to client, "code" to code)
                    }
                } catch (error: Exception) {
                    if (BuildConfig.DEBUG) android.util.Log.d("TvPair", "Rejected " + error.javaClass.simpleName)
                    continue
                }
            }
            error(if (socket.isClosed) "Pairing cancelled." else "Code expired. Get a new code.")
        } finally {
            socket.close()
            server = null
            vault.deleteEntry("pair")
        }
    }

    @Command fun cancelPairing(call: Invoke) {
        server?.close()
        call.resolve()
    }

    override fun onDestroy(activity: androidx.appcompat.app.AppCompatActivity) {
        server?.close()
    }
}
