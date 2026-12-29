import { exportJWK, generateKeyPair, SignJWT } from 'jose'

// Only the isolated browser test process uses this in-memory identity provider.
export const issuer = 'https://login.vibeone.invalid'
export async function installIssuer() {
  const { publicKey, privateKey } = await generateKeyPair('RS256')
  const key = await exportJWK(publicKey)
  const original = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (url.origin !== issuer) return original(input, init)
    switch (url.pathname) {
      case '/.well-known/openid-configuration':
        return Response.json({
          issuer,
          authorization_endpoint: issuer + '/authorize',
          token_endpoint: issuer + '/token',
          jwks_uri: issuer + '/keys',
          response_types_supported: ['code'],
          subject_types_supported: ['public'],
          id_token_signing_alg_values_supported: ['RS256'],
        })
      case '/keys':
        return Response.json({ keys: [{ ...key, alg: 'RS256', use: 'sig', kid: 'fixture' }] })
      case '/token': {
        const code = new URLSearchParams(String(init?.body)).get('code')
        const token = await new SignJWT({ nonce: code })
          .setProtectedHeader({ alg: 'RS256', kid: 'fixture' })
          .setIssuedAt()
          .setIssuer(issuer)
          .setAudience('browser-fixture')
          .setSubject('staff-id')
          .setExpirationTime('2m')
          .sign(privateKey)
        return Response.json({
          access_token: 'test-provider-only',
          token_type: 'Bearer',
          id_token: token,
        })
      }
      default:
        throw Error('Unexpected test issuer endpoint')
    }
  }
}
