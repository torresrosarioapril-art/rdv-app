#!/bin/sh
# Adds the permission texts Apple requires to the generated iOS project.
set -e
PLIST="ios/App/App/Info.plist"
set_key() {
  /usr/libexec/PlistBuddy -c "Delete :$1" "$PLIST" 2>/dev/null || true
  /usr/libexec/PlistBuddy -c "Add :$1 string $2" "$PLIST"
}
set_key NSLocationWhenInUseUsageDescription "Rendez-vous uses your location while the app is open to show how many compatible members are in your area. Strangers only see your area unless you choose to show your pin (about 300 m)."
set_key NSCameraUsageDescription "Rendez-vous uses the camera for your short ID video, which only our review team sees, and for photos you choose to share."
set_key NSMicrophoneUsageDescription "Rendez-vous uses the microphone for your ID video, your voice intro and voice notes you send in chat."
set_key NSPhotoLibraryUsageDescription "Rendez-vous lets you choose profile photos and photos to send in chat."
/usr/libexec/PlistBuddy -c "Delete :ITSAppUsesNonExemptEncryption" "$PLIST" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Add :ITSAppUsesNonExemptEncryption bool false" "$PLIST"
