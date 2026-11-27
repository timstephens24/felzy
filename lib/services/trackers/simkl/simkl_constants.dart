enum SimklCatalogType { movies, tv, anime }

extension SimklCatalogTypeApi on SimklCatalogType {
  String get searchPath => this == SimklCatalogType.movies ? 'movie' : name;

  String get detailPath => this == SimklCatalogType.movies ? 'movies' : name;
}

/// Felzy's public Simkl AUTH V2 registration and endpoints.
/// Previously saved upstream sessions must be reconnected under Felzy's identity.
class SimklConstants {
  SimklConstants._();

  /// Compatibility alias for legacy session handling. Never use the upstream
  /// app registration: old tokens will be rejected and need reauthorization.
  static const String legacyClientId = v2ClientId;

  /// AUTH V2 app, registered as "TV, devices & command line": device flow
  /// only, no client secret. Public by design — on its own it reaches nothing
  /// but public catalog data.
  static const String v2ClientId = 'f746cc55232de6456a8d739cb067f79b5e33a7e3d418304c6e57efc4b864f0d1';

  static const String apiBase = 'https://api.simkl.com';
  static const String dataBase = 'https://data.simkl.in';
  static const String appName = 'felzy';

  // AUTH V2 endpoints.
  static const String deviceAuthorizationUrl = '$apiBase/oauth2/device';
  static const String tokenUrl = '$apiBase/oauth2/token';
  static const String revokeUrl = '$apiBase/oauth2/revoke';

  static const String deviceCodeGrantType = 'urn:ietf:params:oauth:grant-type:device_code';

  /// Requested on every sign-in. Simkl silently downgrades an omitted or
  /// misspelled scope to read-only, so the granted scope is checked for
  /// [writeScope] before a session is accepted.
  static const String scope = 'media:read media:write';
  static const String writeScope = 'media:write';

  /// Minimum gap between the end of one write and the start of the next.
  /// Simkl allows one POST per second per user, and repeated overages extend a
  /// throttling block on the token.
  static const Duration writeSpacing = Duration(seconds: 1);

  static const String _v2AccessTokenPrefix = 'simkl_at_';

  /// AUTH V2 access tokens carry a `simkl_at_` prefix; V1 tokens are 64 hex
  /// characters with none.
  static bool isV2AccessToken(String token) => token.startsWith(_v2AccessTokenPrefix);

  /// Always use Felzy's registration, including when rejecting a legacy session.
  static String clientIdFor(String? accessToken) =>
      accessToken == null || isV2AccessToken(accessToken) ? v2ClientId : legacyClientId;

  static String userAgent(String appVersion) => '$appName/$appVersion';

  /// The app identity Simkl requires on every API URL.
  static Map<String, String> queryParameters({
    required String clientId,
    required String appVersion,
    Map<String, String>? query,
  }) => {...?query, 'client_id': clientId, 'app-name': appName, 'app-version': appVersion};

  /// Identity headers for an API request. Authenticated calls additionally
  /// carry the bearer token; CDN requests deliberately do not receive it.
  static Map<String, String> headers({required String clientId, required String appVersion, String? accessToken}) => {
    'Accept': 'application/json',
    'User-Agent': userAgent(appVersion),
    'simkl-api-key': clientId,
    if (accessToken != null) 'Authorization': 'Bearer $accessToken',
  };

  /// Headers for the OAuth endpoints, whose `client_id` travels in the form
  /// body instead.
  static Map<String, String> oauthHeaders({required String appVersion}) => {
    'Accept': 'application/json',
    'User-Agent': userAgent(appVersion),
  };
}
