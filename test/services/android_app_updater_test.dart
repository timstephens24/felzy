import 'package:flutter_test/flutter_test.dart';
import 'package:plezy/services/android_app_updater.dart';

void main() {
  final digest = 'sha256:${List.filled(64, 'a').join()}';
  const base = 'https://github.com/timstephens24/felzy/releases/download/v0.4.2';

  test('accepts exact versioned and legacy assets from Felzy releases', () {
    expect(AndroidAppUpdater.isValidAsset('$base/Felzy-android-armeabi-v7a-0.4.2.apk', '0.4.2', digest), isTrue);
    expect(AndroidAppUpdater.isValidAsset('$base/Felzy-0.4.2.apk', '0.4.2', digest), isTrue);
    expect(AndroidAppUpdater.isValidAsset('$base/app-felzy.apk', '0.4.2', digest), isTrue);
  });

  test('rejects untrusted hosts, repositories, versions and missing checksums', () {
    for (final url in [
      '$base/Felzy-android-arm64-v8a-0.4.2.apk',
      '$base/Felzy-0.4.1.apk',
      '$base/Felzy-0.4.2.apk?download=1',
      base.replaceFirst('https:', 'http:') + '/Felzy-0.4.2.apk',
      base.replaceFirst('github.com', 'github.com.example.com') + '/Felzy-0.4.2.apk',
      base.replaceFirst('timstephens24', 'someone') + '/Felzy-0.4.2.apk',
      base.replaceFirst('v0.4.2', 'v0.4.3') + '/Felzy-0.4.2.apk',
    ]) {
      expect(AndroidAppUpdater.isValidAsset(url, '0.4.2', digest), isFalse, reason: url);
    }
    for (final invalid in ['', 'sha256:abc', digest.replaceFirst('sha256', 'sha1')]) {
      expect(AndroidAppUpdater.isValidAsset('$base/Felzy-0.4.2.apk', '0.4.2', invalid), isFalse);
    }
  });
}
