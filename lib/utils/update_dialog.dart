import 'package:flutter/material.dart';
import 'dart:io';
import 'package:url_launcher/url_launcher.dart';

import '../i18n/strings.g.dart';
import '../services/update_service.dart';
import '../services/android_app_updater.dart';
import '../widgets/dialog_action_button.dart';
import 'dialogs.dart';
import 'app_logger.dart';

Future<void> showUpdateAvailableDialog(
  BuildContext context,
  Map<String, dynamic> updateInfo, {
  required String title,
  required String dismissLabel,
  bool showSkipVersion = false,
}) {
  if (Platform.isAndroid) {
    return showScopedDialog<void>(
      context: context,
      builder: (_) => _AndroidUpdateDialog(updateInfo: updateInfo, title: title, dismissLabel: dismissLabel),
    );
  }
  return showScopedDialog<void>(
    context: context,
    builder: (dialogContext) {
      final latestVersion = updateInfo['latestVersion'] as String;
      final releaseUrl = updateInfo['releaseUrl'] as String;

      return AlertDialog(
        title: Text(title),
        content: Column(
          mainAxisSize: .min,
          crossAxisAlignment: .start,
          children: [
            Text(
              t.update.versionAvailable(version: latestVersion),
              style: Theme.of(dialogContext).textTheme.titleMedium,
            ),
            const SizedBox(height: 8),
            Text(
              t.update.currentVersion(version: updateInfo['currentVersion']),
              style: Theme.of(dialogContext).textTheme.bodySmall,
            ),
          ],
        ),
        actions: [
          DialogActionButton(onPressed: () => Navigator.pop(dialogContext), label: dismissLabel),
          if (showSkipVersion)
            DialogActionButton(
              onPressed: () async {
                await UpdateService.skipVersion(latestVersion);
                if (dialogContext.mounted) Navigator.pop(dialogContext);
              },
              label: t.update.skipVersion,
            ),
          DialogActionButton(
            onPressed: () async {
              final url = Uri.parse(releaseUrl);
              if (await canLaunchUrl(url)) {
                await launchUrl(url, mode: LaunchMode.externalApplication);
              }
              if (dialogContext.mounted) Navigator.pop(dialogContext);
            },
            label: t.update.viewRelease,
            isPrimary: true,
          ),
        ],
      );
    },
  );
}

class _AndroidUpdateDialog extends StatefulWidget {
  final Map<String, dynamic> updateInfo;
  final String title;
  final String dismissLabel;
  const _AndroidUpdateDialog({required this.updateInfo, required this.title, required this.dismissLabel});

  @override
  State<_AndroidUpdateDialog> createState() => _AndroidUpdateDialogState();
}

class _AndroidUpdateDialogState extends State<_AndroidUpdateDialog> {
  bool _busy = false;
  double? _progress;
  String? _message;

  Future<void> _install() async {
    setState(() {
      _busy = true;
      _message = null;
    });
    try {
      final opened = await AndroidAppUpdater.downloadAndInstall(widget.updateInfo, (progress) {
        if (mounted) setState(() => _progress = progress);
      });
      if (!mounted) return;
      if (opened) {
        Navigator.pop(context);
      } else {
        setState(() => _message = t.update.allowInstall);
      }
    } catch (error, stackTrace) {
      appLogger.e('APK update failed', error: error, stackTrace: stackTrace);
      if (mounted) setState(() => _message = t.update.installFailed);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: !_busy,
    child: AlertDialog(
      title: Text(widget.title),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(t.update.versionAvailable(version: widget.updateInfo['latestVersion'])),
          Text(t.update.currentVersion(version: widget.updateInfo['currentVersion'])),
          if (_busy) ...[
            const SizedBox(height: 16),
            LinearProgressIndicator(value: _progress),
            Text(_progress == null ? t.update.preparingInstall : '${(_progress! * 100).floor()}%'),
          ],
          if (_message != null) ...[const SizedBox(height: 12), Text(_message!)],
        ],
      ),
      actions: [
        DialogActionButton(onPressed: _busy ? null : () => Navigator.pop(context), label: widget.dismissLabel),
        DialogActionButton(onPressed: _busy ? null : _install, label: t.update.installUpdate, isPrimary: true),
      ],
    ),
  );
}
