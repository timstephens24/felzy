import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:path_provider/path_provider.dart';

class AndroidAppUpdater {
  static const _channel = MethodChannel('felzy/app_updates');
  static const _maxApkBytes = 512 * 1024 * 1024;

  /// Accept only this fork's release assets, with GitHub's SHA-256 digest.
  static bool isValidAsset(String url, String version, String digest) {
    final uri = Uri.tryParse(url);
    if (uri == null ||
        uri.scheme != 'https' ||
        uri.host != 'github.com' ||
        uri.userInfo.isNotEmpty ||
        uri.hasQuery ||
        uri.hasFragment ||
        uri.port != 443 ||
        !RegExp(r'^\d+\.\d+\.\d+$').hasMatch(version) ||
        !RegExp(r'^sha256:[a-fA-F0-9]{64}$').hasMatch(digest)) {
      return false;
    }
    return [
      'Felzy-android-armeabi-v7a-$version.apk',
      'Felzy-$version.apk',
      'app-felzy.apk',
    ].any((name) => uri.path == '/timstephens24/felzy/releases/download/v$version/$name');
  }

  /// False means Android's unknown-source permission screen was opened.
  static Future<bool> downloadAndInstall(Map<String, dynamic> update, void Function(double?) onProgress) async {
    final url = update['apkUrl'] as String? ?? '';
    final digest = update['apkDigest'] as String? ?? '';
    final version = update['latestVersion'] as String? ?? '';
    if (!isValidAsset(url, version, digest)) throw const FormatException('Invalid Felzy release asset');
    final directory = Directory('${(await getTemporaryDirectory()).path}/updates');
    await directory.create(recursive: true);
    final file = File('${directory.path}/felzy-update.apk');
    final expected = digest.substring(7).toLowerCase();
    onProgress(null);
    if (!await file.exists() || (await sha256.bind(file.openRead()).first).toString() != expected) {
      final partial = File('${file.path}.part');
      final client = http.Client();
      try {
        final response = await client.send(http.Request('GET', Uri.parse(url))).timeout(const Duration(seconds: 30));
        if (response.statusCode != 200) throw HttpException('APK download failed: ${response.statusCode}');
        final total = response.contentLength;
        if (total != null && total > _maxApkBytes) throw const FormatException('APK is too large');
        var received = 0;
        final sink = partial.openWrite();
        try {
          await for (final chunk in response.stream.timeout(const Duration(seconds: 30))) {
            received += chunk.length;
            if (received > _maxApkBytes) throw const FormatException('APK is too large');
            sink.add(chunk);
            // Bound pending disk writes instead of buffering the APK in memory.
            await sink.flush();
            onProgress(total != null && total > 0 ? (received / total).clamp(0.0, 1.0) : null);
          }
        } finally {
          await sink.close();
        }
        if ((total != null && received != total) ||
            (await sha256.bind(partial.openRead()).first).toString() != expected) {
          throw const FormatException('APK checksum does not match');
        }
        if (await file.exists()) await file.delete();
        await partial.rename(file.path);
      } finally {
        client.close();
        if (await partial.exists()) await partial.delete();
      }
    }
    onProgress(null);
    return await _channel.invokeMethod<bool>('install', {'path': file.path, 'version': version}) ?? false;
  }
}
