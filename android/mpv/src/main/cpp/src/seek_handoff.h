/* SPDX-License-Identifier: GPL-3.0-or-later */
#pragma once

// Caller serializes access. Only an explicitly armed seek can retain a close;
// stopping or changing files cancels the handoff and returns a parked owner.
template<class T> class SeekHandoff {
  T* owner_ = nullptr;
  bool parked_ = false;
public:
  bool Arm(T* owner) {
    if (!owner || (owner_ && owner_ != owner)) return false;
    owner_ = owner;
    return true;
  }
  bool Park(T* owner) {
    if (!owner || owner != owner_ || parked_) return false;
    parked_ = true;
    return true;
  }
  T* Resume() {
    if (!parked_) return nullptr;
    parked_ = false;
    return owner_;
  }
  T* Cancel() {
    T* parked = parked_ ? owner_ : nullptr;
    owner_ = nullptr;
    parked_ = false;
    return parked;
  }
};
