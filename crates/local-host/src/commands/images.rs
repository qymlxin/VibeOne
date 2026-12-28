use crate::error::{Error, Result, check};
use base64::prelude::*;
use rusqlite::{Connection, params};
use zune_jpeg::{
    JpegDecoder,
    zune_core::{bytestream::ZCursor, options::DecoderOptions},
};

const LIMIT: usize = 512 * 1024;

// Canonical canvas export. No application, comment, progressive, second
// image or trailing segments. The decoder validates the actual pixel data.
fn baseline(data: &[u8]) -> bool {
    let Some(mut body) = data
        .strip_prefix(&[0xff, 0xd8])
        .and_then(|b| b.strip_suffix(&[0xff, 0xd9]))
    else {
        return false;
    };
    let mut frame = false;
    while let [0xff, tag, hi, lo, ..] = body {
        let length = u16::from_be_bytes([*hi, *lo]) as usize;
        if length < 2 || length + 2 > body.len() {
            return false;
        }
        body = &body[length + 2..];
        match *tag {
            0xc0 if !frame => frame = true,
            0xc4 | 0xdb | 0xdd => {}
            0xda if frame => {
                return !body.is_empty()
                    && body.last() != Some(&0xff)
                    && body
                        .windows(2)
                        .all(|pair| pair[0] != 0xff || matches!(pair[1], 0 | 0xd0..=0xd7));
            }
            _ => return false,
        }
    }
    false
}

pub fn validate(images: &[String]) -> Result<()> {
    check((1..=2).contains(&images.len()))?;
    for image in images {
        check(image.len() <= LIMIT.div_ceil(3) * 4)?;
        let data = BASE64_STANDARD.decode(image).map_err(|_| Error::Invalid)?;
        check(data.len() <= LIMIT && baseline(&data))?;
        let options = DecoderOptions::default()
            .set_max_width(1600)
            .set_max_height(1600)
            .set_strict_mode(true)
            .jpeg_set_max_scans(1);
        let mut decoder = JpegDecoder::new_with_options(ZCursor::new(&data), options);
        let pixels = decoder.decode().map_err(|_| Error::Invalid)?;
        check(!pixels.is_empty())?;
    }
    Ok(())
}

pub fn read(db: &Connection, p: &str, turn: &str) -> Result<serde_json::Value> {
    check(super::uuid(turn))?;
    let raw:String=db.query_row(
        "SELECT i.payload FROM turn_meta m JOIN turn_images i ON i.project=m.project AND i.batch=m.batch
         WHERE m.project=?1 AND m.turn=?2 AND m.image_count>0",
        params![p,turn],|r|r.get(0))?;
    serde_json::from_str(&raw).map_err(|_| Error::Unavailable)
}
