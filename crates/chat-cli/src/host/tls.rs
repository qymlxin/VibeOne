//! A remote credential is provisioned for exactly one HTTPS origin. Neither a
//! local key file nor an environment proxy can change where that key is sent.
use super::*;
use serde::Deserialize;
use std::{net::IpAddr, sync::Arc};
use tokio_rustls::{
    TlsConnector,
    client::TlsStream,
    rustls::{
        ClientConfig, RootCertStore,
        crypto::aws_lc_rs,
        pki_types::{CertificateDer, ServerName, pem::PemObject},
    },
};

pub(super) const PROFILE: &str = "Use a private CHAT_SERVER_FILE bound to CHAT_ORIGIN for HTTPS. Keep local and server credentials separate.";
const TLS: &str = "Secure connection failed. Check the server name and certificate.";

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Profile {
    origin: String,
    key: String,
    ca_pem: Option<String>,
}

pub(super) struct Server {
    host: String,
    port: u16,
    name: ServerName<'static>,
    connector: TlsConnector,
}

fn endpoint(origin: &str) -> Result<(String, u16, ServerName<'static>)> {
    let uri: hyper::Uri = origin.parse().map_err(|_| ORIGIN)?;
    let authority = uri.authority().ok_or(ORIGIN)?;
    let host = authority.host();
    let port = authority.port_u16().unwrap_or(443);
    let normalized = if authority.port_u16().is_some() {
        format!("{host}:{port}")
    } else {
        host.to_owned()
    };
    if origin != format!("https://{normalized}") || port == 0 || host.is_empty() || host.len() > 253
    {
        return Err(ORIGIN);
    }
    let host = if host.starts_with('[') {
        let inner = host
            .strip_prefix('[')
            .and_then(|s| s.strip_suffix(']'))
            .ok_or(ORIGIN)?;
        if !inner
            .parse::<IpAddr>()
            .is_ok_and(|ip| ip.is_ipv6() && ip.to_string() == inner)
        {
            return Err(ORIGIN);
        }
        inner
    } else {
        if !host
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'.'))
            || host
                .split('.')
                .any(|s| s.is_empty() || s.starts_with('-') || s.ends_with('-') || s.len() > 63)
            || (host.bytes().all(|b| b.is_ascii_digit() || b == b'.')
                && host.parse::<IpAddr>().is_err())
        {
            return Err(ORIGIN);
        }
        host
    };
    Ok((
        host.to_owned(),
        port,
        ServerName::try_from(host.to_owned()).map_err(|_| ORIGIN)?,
    ))
}

fn connector(ca: Option<&str>) -> Result<TlsConnector> {
    let store = match ca {
        Some(pem) => {
            let pem = pem.trim();
            if !pem.starts_with("-----BEGIN CERTIFICATE-----")
                || !pem.ends_with("-----END CERTIFICATE-----")
                || pem.matches("-----BEGIN ").count() != 1
                || pem.matches("-----END ").count() != 1
            {
                return Err(PROFILE);
            }
            let mut store = RootCertStore::empty();
            let cert = CertificateDer::from_pem_slice(pem.as_bytes()).map_err(|_| PROFILE)?;
            store.add(cert).map_err(|_| PROFILE)?;
            store
        }
        None => RootCertStore {
            roots: webpki_roots::TLS_SERVER_ROOTS.to_vec(),
        },
    };
    let config = ClientConfig::builder_with_provider(Arc::new(aws_lc_rs::default_provider()))
        .with_safe_default_protocol_versions()
        .map_err(|_| TLS)?
        .with_root_certificates(store)
        .with_no_client_auth();
    Ok(TlsConnector::from(Arc::new(config)))
}

impl Server {
    pub(super) fn load(origin: &str, path: &Path) -> Result<(Self, HeaderValue)> {
        let (host, port, name) = endpoint(origin)?;
        if path
            .file_name()
            .is_some_and(|s| s == "owner.key" || s == "node.key")
        {
            return Err(PROFILE);
        }
        let raw = private_file(path, 65536).map_err(|_| PROFILE)?;
        let profile: Profile = serde_json::from_str(&raw).map_err(|_| PROFILE)?;
        if profile.origin != origin {
            return Err(PROFILE);
        }
        let auth = bearer(&profile.key).map_err(|_| PROFILE)?;
        Ok((
            Self {
                host,
                port,
                name,
                connector: connector(profile.ca_pem.as_deref())?,
            },
            auth,
        ))
    }
    pub(super) async fn connect(&self) -> Result<TlsStream<TcpStream>> {
        let tcp = TcpStream::connect((self.host.as_str(), self.port))
            .await
            .map_err(|_| NETWORK)?;
        self.connector
            .connect(self.name.clone(), tcp)
            .await
            .map_err(|_| TLS)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn require_one_canonical_https_origin() {
        for origin in [
            "https://chat.example.org",
            "https://localhost:4320",
            "https://[::1]:443",
            "https://127.0.0.1:4320",
        ] {
            assert!(endpoint(origin).is_ok(), "{origin}");
        }
        for origin in [
            "http://chat.example.org",
            "https://Chat.example.org",
            "https://a.example:",
            "https://a.example:0",
            "https://a.example:99999",
            "https://a.example:00080",
            "https://a.example/",
            "https://user@a.example",
            "https://user:pass@a.example",
            "https://a.example?key=1",
            "https://a.example#test",
            "https://a.example./",
            "https://-chat.example",
            "https://127.1",
            "https://[::1%25en0]",
        ] {
            assert!(endpoint(origin).is_err(), "{origin}");
        }
    }
    #[test]
    fn reject_mixed_or_non_certificate_pem() {
        for bad in [
            "",
            "-----BEGIN PRIVATE KEY-----\n-----END PRIVATE KEY-----",
            "-----BEGIN CERTIFICATE-----\n-----END CERTIFICATE-----",
            "-----BEGIN CERTIFICATE-----\n-----BEGIN CERTIFICATE-----\n-----END CERTIFICATE-----",
        ] {
            assert!(connector(Some(bad)).is_err());
        }
    }
}
