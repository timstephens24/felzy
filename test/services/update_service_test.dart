import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:plezy/utils/media_server_http_client.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:plezy/services/base_shared_preferences_service.dart';
import 'package:plezy/services/update_service.dart';

import '../test_helpers/prefs.dart';

void main() {
  const lastCheckKey = 'update_last_check_time';

  setUp(() async {
    resetSharedPreferencesForTest();
    final prefs = await BaseSharedPreferencesService.sharedCache();
    await prefs.setString('update_last_check_version', '1.0.0+1');
  });
  PackageInfo.setMockInitialValues(
    appName: 'Plezy',
    packageName: 'com.plezy.test',
    version: '1.0.0',
    buildNumber: '1',
    buildSignature: '',
  );

  test('malformed cooldown state fails open and removes the invalid value', () async {
    final prefs = await BaseSharedPreferencesService.sharedCache();
    await prefs.setString(lastCheckKey, 'not-an-instant');

    expect(await UpdateService.shouldCheckForUpdates(), isTrue);
    expect(prefs.getString(lastCheckKey), isNull);
  });

  test('future cooldown state fails open and removes the invalid value', () async {
    final prefs = await BaseSharedPreferencesService.sharedCache();
    await prefs.setString(lastCheckKey, DateTime.now().add(const Duration(days: 30)).toIso8601String());

    expect(await UpdateService.shouldCheckForUpdates(), isTrue);
    expect(prefs.getString(lastCheckKey), isNull);
  });

  test('recent valid cooldown state suppresses a duplicate check and remains stored', () async {
    final prefs = await BaseSharedPreferencesService.sharedCache();
    final recent = DateTime.now().subtract(const Duration(minutes: 5)).toIso8601String();
    await prefs.setString(lastCheckKey, recent);

    expect(await UpdateService.shouldCheckForUpdates(), isFalse);
    expect(prefs.getString(lastCheckKey), recent);
  });

  test('old valid cooldown state permits a new check', () async {
    final prefs = await BaseSharedPreferencesService.sharedCache();
    final old = DateTime.now().subtract(const Duration(days: 2)).toIso8601String();
    await prefs.setString(lastCheckKey, old);

    expect(await UpdateService.shouldCheckForUpdates(), isTrue);
    expect(prefs.getString(lastCheckKey), old);
  });

  test('a different installed version or build bypasses a recent cooldown', () async {
    final prefs = await BaseSharedPreferencesService.sharedCache();
    await prefs.setString(lastCheckKey, DateTime.now().toIso8601String());
    for (final previous in ['0.9.0+1', '1.0.0+2']) {
      await prefs.setString('update_last_check_version', previous);
      expect(await UpdateService.shouldCheckForUpdates(), isTrue);
    }
    await prefs.setString('update_last_check_version', '1.0.0+1');
    expect(await UpdateService.shouldCheckForUpdates(), isFalse);
  });

  test('an older installation without versioned cooldown state checks immediately', () async {
    final prefs = await BaseSharedPreferencesService.sharedCache();
    await prefs.setString(lastCheckKey, DateTime.now().toIso8601String());
    await prefs.remove('update_last_check_version');
    expect(await UpdateService.shouldCheckForUpdates(), isTrue);
  });

  final failedResponses = <String, Future<http.Response> Function()>{
    'timeout': () async => throw TimeoutException('request timed out'),
    'non-200 response': () async => http.Response('unavailable', 503),
    'parse failure': () async => http.Response('not-json', 200, headers: {'content-type': 'application/json'}),
  };

  test('checks Felzy releases and ignores the older Plezy-branded APK', () async {
    final client = MediaServerHttpClient(
      client: MockClient((request) async {
        expect(request.url.path, '/repos/timstephens24/felzy/releases');
        return http.Response(
          jsonEncode([
            {
              'tag_name': 'v99.0.0',
              'assets': [
                {'name': 'app-plezy-fel.apk'},
              ],
            },
            {
              'tag_name': 'v2.0.0',
              'prerelease': true,
              'html_url': 'https://github.com/timstephens24/felzy/releases/tag/v2.0.0',
              'published_at': '2026-11-27',
              'assets': [
                {
                  'name': 'Felzy-android-armeabi-v7a-2.0.0.apk',
                  'browser_download_url':
                      'https://github.com/timstephens24/felzy/releases/download/v2.0.0/Felzy-android-armeabi-v7a-2.0.0.apk',
                  'digest': 'sha256:platform-digest',
                },
                {
                  'name': 'Felzy-2.0.0.apk',
                  'browser_download_url':
                      'https://github.com/timstephens24/felzy/releases/download/v2.0.0/Felzy-2.0.0.apk',
                  'digest': 'sha256:test-digest',
                },
              ],
            },
            {
              'tag_name': 'v1.1.0',
              'assets': [
                {'name': 'app-felzy.apk'},
              ],
            },
            {
              'tag_name': 'v98.0.0',
              'assets': [
                {'name': 'Felzy-2.0.0.apk'},
              ],
            },
            {
              'tag_name': 'v3.0.0',
              'draft': true,
              'assets': [
                {'name': 'app-felzy.apk'},
              ],
            },
          ]),
          200,
          headers: {'content-type': 'application/json'},
        );
      }),
    );
    addTearDown(client.close);
    final result = await UpdateService.debugPerformUpdateCheck(
      respectCooldown: false,
      client: client,
      throwOnFailure: true,
    );
    expect(result?['latestVersion'], '2.0.0');
    expect(result?['apkUrl'], endsWith('/Felzy-android-armeabi-v7a-2.0.0.apk'));
    expect(result?['apkDigest'], 'sha256:platform-digest');
  });

  test('manual check ignores skipped version but startup respects it', () async {
    await UpdateService.skipVersion('2.0.0');
    final client = MediaServerHttpClient(
      client: MockClient(
        (_) async => http.Response(
          jsonEncode([
            {
              'tag_name': 'v2.0.0',
              'html_url': 'https://github.com/timstephens24/felzy/releases/tag/v2.0.0',
              'published_at': '2026-11-28',
              'assets': [
                {'name': 'Felzy-2.0.0.apk'},
              ],
            },
          ]),
          200,
          headers: {'content-type': 'application/json'},
        ),
      ),
    );
    addTearDown(client.close);
    expect(await UpdateService.debugPerformUpdateCheck(respectCooldown: true, client: client), isNull);
    final result = await UpdateService.debugPerformUpdateCheck(respectCooldown: false, client: client);
    expect(result?['latestVersion'], '2.0.0');
  });

  test('missing compatible releases reports a failed check rather than up to date', () async {
    final client = MediaServerHttpClient(
      client: MockClient((_) async => http.Response('[]', 200, headers: {'content-type': 'application/json'})),
    );
    addTearDown(client.close);
    await expectLater(
      UpdateService.debugPerformUpdateCheck(respectCooldown: false, client: client, throwOnFailure: true),
      throwsFormatException,
    );
  });

  for (final failure in failedResponses.entries) {
    test('a manual check reports a ${failure.key} as a failure, not as the latest version', () async {
      final client = MediaServerHttpClient(client: MockClient((_) => failure.value()));
      addTearDown(client.close);

      await expectLater(
        UpdateService.debugPerformUpdateCheck(respectCooldown: false, client: client, throwOnFailure: true),
        throwsA(anything),
      );
    });
  }

  test('a manual check that finds no newer release returns null', () async {
    final client = MediaServerHttpClient(
      client: MockClient(
        (_) async => http.Response(
          jsonEncode([
            {
              'tag_name': 'v1.0.0',
              'html_url': 'https://example.com',
              'published_at': '2026-01-01',
              'assets': [
                {'name': 'app-felzy.apk'},
              ],
            },
          ]),
          200,
          headers: {'content-type': 'application/json'},
        ),
      ),
    );
    addTearDown(client.close);

    expect(
      await UpdateService.debugPerformUpdateCheck(respectCooldown: false, client: client, throwOnFailure: true),
      isNull,
    );
  });

  for (final failure in failedResponses.entries) {
    test('startup ${failure.key} records cooldown before request and manual check bypasses it', () async {
      final prefs = await BaseSharedPreferencesService.sharedCache();
      final cooldownAtRequest = <String?>[];
      var requestCount = 0;
      final client = MediaServerHttpClient(
        client: MockClient((_) async {
          requestCount++;
          cooldownAtRequest.add(prefs.getString(lastCheckKey));
          return failure.value();
        }),
      );
      addTearDown(client.close);

      expect(await UpdateService.debugPerformUpdateCheck(respectCooldown: true, client: client), isNull);
      expect(requestCount, 1);
      expect(cooldownAtRequest.single, isNotNull);
      final recordedCooldown = prefs.getString(lastCheckKey);
      expect(recordedCooldown, cooldownAtRequest.single);
      expect(DateTime.now().difference(DateTime.parse(recordedCooldown!)), lessThan(const Duration(minutes: 1)));

      expect(await UpdateService.debugPerformUpdateCheck(respectCooldown: true, client: client), isNull);
      expect(requestCount, 1, reason: 'a simulated next launch must honor the failed attempt cooldown');

      expect(await UpdateService.debugPerformUpdateCheck(respectCooldown: false, client: client), isNull);
      expect(requestCount, 2, reason: 'an explicit manual check must bypass a recent startup cooldown');
      expect(
        prefs.getString(lastCheckKey),
        recordedCooldown,
        reason: 'manual checks must not rewrite startup cooldown',
      );
    });
  }
}
