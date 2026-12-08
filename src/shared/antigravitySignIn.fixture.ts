// What a signed-out `agy acp --gemini-dir <profile> --login` (1.5.26) printed on the box with no display,
// 2026-12-08; the challenge and state are masked.
export const AGY_LOGIN_LINK =
  'https://accounts.google.com/o/oauth2/auth?access_type=offline&client_id=1071006060591-tmhssin2h21lcre235vtolojh4g403ep.apps.googleusercontent.com&code_challenge=X&code_challenge_method=S256&prompt=consent&redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&response_type=code&scope=https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fcloud-platform+https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fuserinfo.email+https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fuserinfo.profile+https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fcclog+https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fexperimentsandconfigs+https%3A%2F%2Fwww.googleapis.com%2Fauth%2Faicode+openid&state=X'
export const AGY_LOGIN_OUTPUT = `Open this link in a browser to log in with Google:\n\n  ${AGY_LOGIN_LINK}\n\nThen paste the authorization code, or the full URL of the page you land on, and press Enter:\n`
export const AGY_REFUSED_OUTPUT = '\ncouldn\'t log in: token exchange failed: oauth2: "invalid_grant" "Malformed auth code."\n'
