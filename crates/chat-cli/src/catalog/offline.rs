//! Verify every byte locally, including the independently pinned catalog.
//! Use strict arguments and never load a Host credential on this path.
use super::{
    Catalog, Result, clean,
    files::Directory,
    json,
    signature::{self, Policy},
};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, path::Path};

const OPTIONS: &str = "Expected --source DIR --signature FILE.sig --signers FILE.signers --principal NAME --sha256 EXPECTED_DIGEST [--revocations FILE.pub|FILE.krl].";
const PACKAGE: &str = "App catalog, expected digest or referenced bundle is invalid.";

fn digest(data: &[u8]) -> String {
    Sha256::digest(data)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

struct Options<'a>(BTreeMap<&'a str, &'a str>);

impl<'a> Options<'a> {
    fn parse(args: &'a [String]) -> Result<Self> {
        let mut opts = BTreeMap::new();
        let mut args = args.iter();
        while let Some(key) = args.next() {
            let value = args.next().ok_or(OPTIONS)?;
            if !key.starts_with("--")
                || value.is_empty()
                || value.starts_with("--")
                || opts.insert(key.as_str(), value.as_str()).is_some()
            {
                return Err(OPTIONS);
            }
        }
        Ok(Self(opts))
    }
    fn take(&mut self, key: &str) -> Result<&'a str> {
        self.0.remove(key).ok_or(OPTIONS)
    }
    fn policy(&mut self, exclude: &[&Path]) -> Result<Policy> {
        let signature =
            signature::external(Path::new(self.take("--signature")?), exclude, &["sig"])?;
        let signers =
            signature::external(Path::new(self.take("--signers")?), exclude, &["signers"])?;
        let principal = self.take("--principal")?.to_owned();
        let revoked = self
            .0
            .remove("--revocations")
            .map(|s| signature::external(Path::new(s), exclude, &["pub", "krl"]))
            .transpose()?;
        Ok(Policy {
            signature,
            signers,
            principal,
            revoked,
        })
    }
}

fn verify(dir: &Directory, raw: &[u8]) -> Result<Catalog> {
    let catalog: Catalog = serde_json::from_slice(raw).map_err(|_| PACKAGE)?;
    if !catalog.valid() {
        return Err(PACKAGE);
    }
    for bundle in &catalog.apps {
        let name = format!("{}.mjs", bundle.digest);
        let bytes = dir.read(name.as_ref())?;
        if digest(&bytes) != bundle.digest {
            return Err(PACKAGE);
        }
    }
    Ok(catalog)
}

pub(crate) fn run(args: &[String]) -> Result<()> {
    let mut flags = Options::parse(args)?;
    let source = Directory::open(Path::new(flags.take("--source")?))?;
    let pin = flags.take("--sha256")?;
    let policy = flags.policy(&[&source.path])?;
    if !flags.0.is_empty() {
        return Err(OPTIONS);
    }
    let raw = source.read("catalog.json".as_ref())?;
    if pin != digest(&raw) {
        return Err(PACKAGE);
    }
    policy.verify(&raw)?;
    let catalog = verify(&source, &raw)?;
    let apps:Vec<_>=catalog.apps.iter().map(|bundle|{
        let m=&bundle.manifest;
        json!({"id":m.id,"version":m.version,"name":clean(&m.name),"permission":m.permissions[0],"digest":bundle.digest,
            "commands":m.commands.iter().map(|v|&v.id).collect::<Vec<_>>(),
            "panels":m.panels.iter().map(|v|&v.id).collect::<Vec<_>>()})
    }).collect();
    println!(
        "{}",
        json!({"mode":"verify","project":catalog.project,"catalogSha256":pin,
        "signer":policy.principal,"apps":apps})
    );
    Ok(())
}
