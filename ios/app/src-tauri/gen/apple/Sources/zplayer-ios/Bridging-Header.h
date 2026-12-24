// Rust functions that Swift calls (src/native.rs and src/card.rs).
#pragma once
#include <stdbool.h>
#include <stdint.h>

void zp_reply(uint64_t id, bool ok, const char *text);
void zp_card_action(const char *action, void *context, void (*done)(void *context, const char *json));
