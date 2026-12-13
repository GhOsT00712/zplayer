package io.zplayer.android

import androidx.activity.result.ActivityResult
import com.journeyapps.barcodescanner.ScanOptions
import com.journeyapps.barcodescanner.ScanIntentResult
import android.util.Base64
import java.io.DataOutputStream
import java.net.*
import java.security.MessageDigest
import java.security.cert.X509Certificate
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
class PairPlugin(private val host: Activity) : Plugin(host) {
    private var target: JSONObject? = null

    @Command fun scan(call: Invoke) {
        target = null
        if (Build.VERSION.SDK_INT >= 37 && host.checkSelfPermission(LAN) != PackageManager.PERMISSION_GRANTED)
            requestPermissionForAlias("lan", call, "launchScanner")
        else launchScanner(call)
    }

    @PermissionCallback fun launchScanner(call: Invoke) {
        if (Build.VERSION.SDK_INT >= 37 && host.checkSelfPermission(LAN) != PackageManager.PERMISSION_GRANTED)
            return call.reject("Allow local network access to connect your TV.")
        val options = ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE)
            .setBeepEnabled(false).setPrompt("Scan the code on your own ZPLAYER TV")
        startActivityForResult(call, options.createScanIntent(host), "scanned")
    }

    @ActivityCallback fun scanned(call: Invoke, result: ActivityResult) {
        val raw = ScanIntentResult.parseActivityResult(result.resultCode, result.data).contents
            ?: return call.reject(if (host.checkSelfPermission("android.permission.CAMERA") == PackageManager.PERMISSION_GRANTED)
                "Scan cancelled." else "Allow camera access in Settings to scan the TV code.")
        try {
            val qr = JSONObject(raw)
            val ip = qr.getString("ip")
            require(ip.matches(Regex("[0-9]{1,3}([.][0-9]{1,3}){3}")) && InetAddress.getByName(ip).isSiteLocalAddress)
            require(qr.getInt("v") == 1 && qr.getInt("port") in 1024..65535)
            require(Base64.decode(qr.getString("pin"), Base64.NO_WRAP).size == 32)
            val token = Regex("[a-zA-Z0-9_-]{43}")
            require(token.matches(qr.getString("session")) && token.matches(qr.getString("challenge")))
            target = qr
            call.resolveObject(mapOf("challenge" to qr.getString("challenge")))
        } catch (_: Exception) { call.reject("Scan a ZPLAYER TV pairing code.") }
    }

    @Command fun sendCode(call: Invoke) {
        val qr = target ?: return call.reject("Scan a new code.")
        target = null
        thread {
            try {
                val pin = Base64.decode(qr.getString("pin"), Base64.NO_WRAP)
                val trust = object : X509TrustManager {
                    override fun getAcceptedIssuers() = emptyArray<X509Certificate>()
                    override fun checkClientTrusted(chain: Array<X509Certificate>, type: String) = error("Client certificate")
                    override fun checkServerTrusted(chain: Array<X509Certificate>, type: String) {
                        val hash = MessageDigest.getInstance("SHA-256").digest(chain.first().encoded)
                        if (!MessageDigest.isEqual(pin, hash)) throw java.security.cert.CertificateException("Wrong TV")
                    }
                }
                val context = SSLContext.getInstance("TLS").apply { init(null, arrayOf(trust), null) }
                (context.socketFactory.createSocket() as SSLSocket).use { socket ->
                    socket.soTimeout = 6000
                    socket.connect(InetSocketAddress(qr.getString("ip"), qr.getInt("port")), 5000)
                    socket.startHandshake()
                    val packet = JSONObject(call.getRawArgs()).put("session", qr.getString("session"))
                    DataOutputStream(socket.outputStream).writeUTF(packet.toString())
                    check(socket.inputStream.read() == 1)
                }
                call.resolve()
            } catch (_: Exception) {
                call.reject("TV unreachable or code expired. Check both devices are on the same network and scan a new code.")
            }
        }
    }
}
