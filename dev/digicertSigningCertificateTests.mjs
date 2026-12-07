import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

import { matchesPublisher, pickCertificate, subjectMap } from './digicertSigningCertificate.mjs';

const require = createRequire(import.meta.url);
const { parseDn } = createRequire(require.resolve('electron-updater'))('builder-util-runtime');

// The public signing certificate of released Windows installers, and its issuing CA as a stranger
const RELEASE_SIGNER = [
  'MIIHKzCCBROgAwIBAgIQCgE6YO6pcuKjGd70EkxbUDANBgkqhkiG9w0BAQsFADBpMQswCQYDVQQGEwJVUzEXMBUGA1UEChMO',
  'RGlnaUNlcnQsIEluYy4xQTA/BgNVBAMTOERpZ2lDZXJ0IFRydXN0ZWQgRzQgQ29kZSBTaWduaW5nIFJTQTQwOTYgU0hBMzg0',
  'IDIwMjEgQ0ExMB4XDTI1MDgxMjAwMDAwMFoXDTI4MDgxMTIzNTk1OVowgbMxEzARBgsrBgEEAYI3PAIBAxMCQUUxFjAUBgsr',
  'BgEEAYI3PAIBAhMFRHViYWkxHTAbBgNVBA8MFFByaXZhdGUgT3JnYW5pemF0aW9uMQ4wDAYDVQQFEwUxNjUxMjELMAkGA1UE',
  'BhMCQUUxDjAMBgNVBAcTBUR1YmFpMRswGQYDVQQKExJBTllXQVkgTEFCUyAtIEZaQ08xGzAZBgNVBAMTEkFOWVdBWSBMQUJT',
  'IC0gRlpDTzCCAaIwDQYJKoZIhvcNAQEBBQADggGPADCCAYoCggGBAMJvJmKNFCIZduxxyxWt2x2RsFhz/r7Z8t7AEizhplSz',
  '6y6xYTNAIGRg6ITu76NL+1dejWXvfdKiCbERF/frdx3F4lKXg6svNuILAP3+oVq7QluJWD0sLcD4kTStZRDTJ4OVHxm4pQsf',
  'ww1Gm8A5SaAeCG3u/V/bgDwCZ6v1M43Gy93WSlx4cCSW+g4xIHMXOD6I03teh4DGT4lOA1LAl7eHwnwp6lYSPoMoz5T+l/pr',
  'ZQsMa9bU12SfNf0HDJiGT9Bj/bZRT0m1LlrD7j6yWetkiVfIaooXWDkVDfBdCzezjOn2cJT9fhkhqE/CAsQqj4pvhQ5/WPlx',
  'zBS2ugTrZPXN8OIk8C8rbBzmMhXTesdPXkqHSk+LtN//3c4DHwTSdRKekan0f4BisY4/TjRgjUJFZckkbks3KBr37sGGhzPI',
  'b8MFnbNOI7OgPlAJyatsui54MUaPHW3W2KMdhZ45NeZyVHS/8ZeZeNLTMhGfvRc8R0a/8OvbqDwAiGWm01IAewIDAQABo4IC',
  'AjCCAf4wHwYDVR0jBBgwFoAUaDfg67Y7+F8Rhvv+YXsIiGX0TkIwHQYDVR0OBBYEFDSM8xk9mvHZg9bCA1aUVUN+tmv4MD0G',
  'A1UdIAQ2MDQwMgYFZ4EMAQMwKTAnBggrBgEFBQcCARYbaHR0cDovL3d3dy5kaWdpY2VydC5jb20vQ1BTMA4GA1UdDwEB/wQE',
  'AwIHgDATBgNVHSUEDDAKBggrBgEFBQcDAzCBtQYDVR0fBIGtMIGqMFOgUaBPhk1odHRwOi8vY3JsMy5kaWdpY2VydC5jb20v',
  'RGlnaUNlcnRUcnVzdGVkRzRDb2RlU2lnbmluZ1JTQTQwOTZTSEEzODQyMDIxQ0ExLmNybDBToFGgT4ZNaHR0cDovL2NybDQu',
  'ZGlnaWNlcnQuY29tL0RpZ2lDZXJ0VHJ1c3RlZEc0Q29kZVNpZ25pbmdSU0E0MDk2U0hBMzg0MjAyMUNBMS5jcmwwgZQGCCsG',
  'AQUFBwEBBIGHMIGEMCQGCCsGAQUFBzABhhhodHRwOi8vb2NzcC5kaWdpY2VydC5jb20wXAYIKwYBBQUHMAKGUGh0dHA6Ly9j',
  'YWNlcnRzLmRpZ2ljZXJ0LmNvbS9EaWdpQ2VydFRydXN0ZWRHNENvZGVTaWduaW5nUlNBNDA5NlNIQTM4NDIwMjFDQTEuY3J0',
  'MAkGA1UdEwQCMAAwDQYJKoZIhvcNAQELBQADggIBAFWeQzG31oUjAqus2RGDVbEULyZOiYBwjRZKzkPLH+PEhcG4TM+MDds/',
  '+6cpQME8+Z8potG+DbpVHbw0hASGZZL4n4q+tYFPKh9vrTScAIa8EhF+5YqK1ou06AHk1Pmw/Bvr0Gv8pHl1Vwz1rwZUt2Ve',
  'VSA11AQZXCgxXJv6EAf/hV0yMGhAtBxk5EFJQqj7ALQN6XQo3vsMi8Pe07yo1kmrUJ6ImPIiqZoPuTMyFVzB3DeciFa2HV9p',
  'hv7ft/2R2JlpuXlTBqvpUVqmoE9fxV/UGroydd2J0MWYDobAGoks//nwIlHIzXcsXDwb+aloJHjM4sOUVx/XCWcnFObWV3Mx',
  '5VsDL7GqfAo8oFyRNWqY3jDz+321F/0K7gA6du2FzgRFRGbJ+ZzGiQGjKUAapDmCaWAbM4HOhcmoK5h8avAhTCes0LZ04Q2A',
  'LS9VOLBKlD03gbHASVWFX1XrCbqGUAywzrKZIWEvrUAP1fpPJ/1UK4yRycEeFEBeVqVXlRiWcmR6/7Fyle1Xo1ErhMqBapZQ',
  'HiwkbuXB1dttV/Zh7zSTpm/PO8WowgHCgbb7Kw5NaZXHcdCTZuvuYAPFLqEzsHlSwtc/zGd/mYEmruPeZh47TA9Kr0TopiVr',
  'FTSNNF6wNtg7C2Gkue0PyYc5LOyq0hzz9b384rAlx/mxrUkqaXDo',
].join('');
const DIGICERT_CA = [
  'MIIGsDCCBJigAwIBAgIQCK1AsmDSnEyfXs2pvZOu2TANBgkqhkiG9w0BAQwFADBiMQswCQYDVQQGEwJVUzEVMBMGA1UEChMM',
  'RGlnaUNlcnQgSW5jMRkwFwYDVQQLExB3d3cuZGlnaWNlcnQuY29tMSEwHwYDVQQDExhEaWdpQ2VydCBUcnVzdGVkIFJvb3Qg',
  'RzQwHhcNMjEwNDI5MDAwMDAwWhcNMzYwNDI4MjM1OTU5WjBpMQswCQYDVQQGEwJVUzEXMBUGA1UEChMORGlnaUNlcnQsIElu',
  'Yy4xQTA/BgNVBAMTOERpZ2lDZXJ0IFRydXN0ZWQgRzQgQ29kZSBTaWduaW5nIFJTQTQwOTYgU0hBMzg0IDIwMjEgQ0ExMIIC',
  'IjANBgkqhkiG9w0BAQEFAAOCAg8AMIICCgKCAgEA1bQvQtAorXi3XdU5WRuxiEL1M4zrPYGXcMW7xIUmMJ+kjmjYXPXrNCQH',
  '4UtP03hD9BfXHtr50tVnGlJPDqFX/IiZwZHMgQM+TXAkZLON4gh9NH1MgFcSa0OamfLFOx/y78tHWhOmTLMBICXzENOLsvsI',
  '8IrgnQnAZaf6mIBJNYc9URnokCF4RS6hnyzhGMIazMXuk0lwQjKP+8bqHPNlaJGiTUyCEUhSaN4QvRRXXegYE2XFf7JPhSxI',
  'pFaENdb5LpyqABXRN/4aBpTCfMjqGzLmysL0p6MDDnSlrzm2q2AS4+jWufcx4dyt5Big2MEjR0ezoQ9uo6ttmAaDG7dqZy3S',
  'vUQakhCBj7A7CdfHmzJawv9qYFSLScGT7eG0XOBv6yb5jNWy+TgQ5urOkfW+0/tvk2E0XLyTRSiDNipmKF+wc86LJiUGsoPU',
  'XPYVGUztYuBeM/Lo6OwKp7ADK5GyNnm+960IHnWmZcy740hQ83eRGv7bUKJGyGFYmPV8AhY8gyitOYbs1LcNU9D4R+Z1MI3s',
  'MJN2FKZbS110YU0/EpF23r9Yy3IQKUHw1cVtJnZoEUETWJrcJisB9IlNWdt4z4FKPkBHX8mBUHOFECMhWWCKZFTBzCEa6DgZ',
  'fGYczXg4RTCZT/9jT0y7qg0IU0F8WD1Hs/q27IwyCQLMbDwMVhECAwEAAaOCAVkwggFVMBIGA1UdEwEB/wQIMAYBAf8CAQAw',
  'HQYDVR0OBBYEFGg34Ou2O/hfEYb7/mF7CIhl9E5CMB8GA1UdIwQYMBaAFOzX44LScV1kTN8uZz/nupiuHA9PMA4GA1UdDwEB',
  '/wQEAwIBhjATBgNVHSUEDDAKBggrBgEFBQcDAzB3BggrBgEFBQcBAQRrMGkwJAYIKwYBBQUHMAGGGGh0dHA6Ly9vY3NwLmRp',
  'Z2ljZXJ0LmNvbTBBBggrBgEFBQcwAoY1aHR0cDovL2NhY2VydHMuZGlnaWNlcnQuY29tL0RpZ2lDZXJ0VHJ1c3RlZFJvb3RH',
  'NC5jcnQwQwYDVR0fBDwwOjA4oDagNIYyaHR0cDovL2NybDMuZGlnaWNlcnQuY29tL0RpZ2lDZXJ0VHJ1c3RlZFJvb3RHNC5j',
  'cmwwHAYDVR0gBBUwEzAHBgVngQwBAzAIBgZngQwBBAEwDQYJKoZIhvcNAQEMBQADggIBADojRD2NCHbuj7w6mdNW4AIapfhI',
  'NPMstuZ0ZveUcrEAyq9sMCcTEp6QRJ9L/Z6jfCbVN7w6XUhtldU/SfQnuxaBRVD9nL22heB2fjdxyyL3WqqQz/WTauPrINHV',
  'UHmImoqKwba9oUgYftzYgBoRGRjNYZmBVvbJ43bnxOQbX0P4PpT/djk9ntSZz0rdKOtfJqGVWEjVGv7XJz/9kNF2ht0csGBc',
  '8w2o7uCJob054ThO2m67Np375SFTWsPK6Wrxoj7bQ7gzyE84FJKZ9d3OVG3ZXQIUH0AzfAPilbLCIXVzUstG2MQ0HKKlS43N',
  'b3Y3LIU/Gs4m6Ri+kAewQ3+ViCCCcPDMyu/9KTVcH4k4Vfc3iosJocsL6TEa/y4ZXDlx4b6cpwoG1iZnt5LmTl/eeqxJzy6k',
  'dJKt2zyknIYf48FWGysj/4+16oh7cGvmoLr9Oj9FpsToFpFSi0HASIRLlk2rREDjjfAVKM7t8RhWByovEMQMCGQ8M4+uKIw8',
  'y4+ICw2/O/TOHnuO77Xry7fwdxPm5yg/rBKupS8ibEH5glwVZsxsDsrFhsP2JjMMB0ug0wcCampAMEhLNKhRILutG4UI4lkN',
  'bcoFUCvqShyepf2gpx8GdOfy1lKQ/a+FSCH5Vzu0nAPthkX0tGFuv2jiJmCG6sivqf6UHedjGzqGVnhOsubject=jurisdic',
  'tionC=AE, jurisdictionST=Dubai, businessCategory=Private Organization, serialNumber=16512, C=AE,',
  'L=Dubai, O=ANYWAY LABS - FZCO, CN=ANYWAY LABS - FZCOissuer=C=US, O=DigiCert, Inc., CN=DigiCert',
  'Trusted G4 Code Signing RSA4096 SHA384 2021 CA1',
].join('');

const PUBLISHER = ['CN=ANYWAY LABS - FZCO, O=ANYWAY LABS - FZCO, L=Dubai, C=AE'];

describe('DigiCert signing certificate choice', () => {
  it('picks the active certificate whose subject installed clients accept', () => {
    const chosen = pickCertificate([
      { id: 'ca', alias: 'stranger', cert: DIGICERT_CA },
      { id: 'leaf', alias: 'release', cert: RELEASE_SIGNER },
    ], PUBLISHER, parseDn);
    assert.equal(chosen.id, 'leaf');
  });

  it('refuses to sign when no active certificate would pass the client check', () => {
    assert.throws(
      () => pickCertificate([{ id: 'ca', alias: 'stranger', cert: DIGICERT_CA }], PUBLISHER, parseDn),
      /No active certificate matches/,
    );
  });

  it('matches case-sensitively, as electron-updater does', () => {
    const subject = subjectMap('C=AE\nL=Dubai\nO=ANYWAY LABS - FZCO\nCN=ANYWAY LABS - FZCO');
    assert.ok(matchesPublisher(subject, PUBLISHER, parseDn));
    assert.ok(!matchesPublisher(subject, ['CN=ANYWAY LABS - FZCO, O=Anyway Labs - FZCO, L=Dubai, C=AE'], parseDn));
    assert.ok(!matchesPublisher(subject, ['CN=ANYWAY LABS - FZCO, O=ANYWAY LABS - FZCO, L=Dubai, C=US'], parseDn));
    assert.ok(matchesPublisher(subject, ['ANYWAY LABS - FZCO'], parseDn));
  });

  it('reads escaped commas in a subject value', () => {
    assert.equal(subjectMap('O=DigiCert\\, Inc.').get('O'), 'DigiCert, Inc.');
  });
});
