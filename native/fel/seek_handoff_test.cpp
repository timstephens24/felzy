/* SPDX-License-Identifier: GPL-3.0-or-later */
#include <cassert>
#include <cstdio>
#include "seek_handoff.h"

int main()
{
    int first = 1, other = 2;
    SeekHandoff<int> handoff;
    assert(!handoff.Park(&first)); // ordinary stop cannot be retained
    assert(!handoff.Arm(nullptr));
    assert(handoff.Arm(&first));
    assert(!handoff.Arm(&other)); // never retain another codec's close
    assert(!handoff.Park(&other));
    assert(handoff.Park(&first));
    assert(!handoff.Park(&first));
    assert(handoff.Arm(&first)); // another key press while awaiting first packet
    assert(handoff.Resume() == &first);
    assert(!handoff.Resume());
    assert(handoff.Park(&first)); // another seek within the same burst
    assert(handoff.Resume() == &first);
    assert(!handoff.Cancel()); // live session belongs to the decoder, not us
    assert(!handoff.Park(&first));
    assert(handoff.Arm(&first));
    assert(handoff.Park(&first));
    assert(handoff.Cancel() == &first); // stop must dispose the parked owner
    assert(!handoff.Cancel());
    assert(!handoff.Resume());
    assert(handoff.Arm(&other));
    assert(handoff.Park(&other));
    assert(handoff.Resume() == &other);
    assert(!handoff.Cancel());
    std::puts("PASS: seek handoff, repeated seeks, unrelated owners, cancellation and ordinary shutdown");
}
