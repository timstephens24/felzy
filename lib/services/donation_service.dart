import 'package:plezy/utils/platform_detector.dart';

class DonationService {
  // Configure only after the maintainer has created their own public support page.
  static const String donationUrl = String.fromEnvironment('DONATION_URL');

  /// Suppressed inside a packaged (MSIX/Store) install: Microsoft Store policy
  /// treats a link that solicits payment outside the Store as a commerce
  /// mechanism, so the tile is a certification risk there. Every other Windows
  /// build shape and every other platform keeps it.
  static bool get isEnabled {
    final uri = Uri.tryParse(donationUrl);
    return const bool.fromEnvironment('ENABLE_DONATIONS', defaultValue: false) &&
        uri != null &&
        uri.scheme == 'https' &&
        uri.host.isNotEmpty &&
        !PlatformDetector.isPackagedInstall();
  }
}
