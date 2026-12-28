//! Read one bounded raster and re-encode the displayed pixels. Never send
//! original metadata, embedded payloads or animation streams to a WebContents.
use super::{DENIED, resolve};
use base64::prelude::{BASE64_STANDARD, Engine as _};
use image::{
    DynamicImage, ImageDecoder, ImageEncoder, ImageFormat, ImageReader, Limits,
    codecs::png::PngEncoder,
};
use serde_json::{Value, json};
use std::{
    io::{Cursor, Read},
    path::Path,
};

const MAX_BYTES: u64 = 2 * 1024 * 1024;
const MAX_PIXELS: u64 = 4 * 1024 * 1024;
const MAX_EDGE: u32 = 4096;
const THUMB: u32 = 1024;
const INVALID: &str = "请选择有效的 PNG、JPEG、GIF 或 WebP 图片";
const LARGE: &str = "图片过大，最多 2 MiB、419 万像素，单边不超过 4096";

pub fn image(root: &Path, path: &str) -> Result<Value, String> {
    let format = match path
        .rsplit_once('.')
        .map(|(_, ext)| ext.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => ImageFormat::Png,
        Some("jpeg" | "jpg") => ImageFormat::Jpeg,
        Some("gif") => ImageFormat::Gif,
        Some("webp") => ImageFormat::WebP,
        _ => return Err(INVALID.into()),
    };
    let file = resolve(root, path, false)?;
    let mut bytes = Vec::new();
    file.take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| DENIED)?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(LARGE.into());
    }
    if image::guess_format(&bytes).ok() != Some(format) {
        return Err(INVALID.into());
    }
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_EDGE);
    limits.max_image_height = Some(MAX_EDGE);
    limits.max_alloc = Some(32 * 1024 * 1024);
    let mut reader = ImageReader::with_format(Cursor::new(&bytes), format);
    reader.limits(limits);
    let mut decoder = reader.into_decoder().map_err(|e| match e {
        image::ImageError::Limits(_) => LARGE,
        _ => INVALID,
    })?;
    let (w, h) = decoder.dimensions();
    if w == 0
        || h == 0
        || w as u64 * h as u64 > MAX_PIXELS
        || decoder.total_bytes() > 32 * 1024 * 1024
    {
        return Err(LARGE.into());
    }
    let orientation = decoder.orientation().map_err(|_| INVALID)?;
    let mut raster = DynamicImage::from_decoder(decoder).map_err(|_| INVALID)?;
    raster.apply_orientation(orientation);
    let (width, height) = (raster.width(), raster.height());
    if width > THUMB || height > THUMB {
        raster = raster.thumbnail(THUMB, THUMB);
    }
    let frame = raster.into_rgba8();
    let mut output = Vec::new();
    PngEncoder::new(&mut output)
        .write_image(
            frame.as_raw(),
            frame.width(),
            frame.height(),
            image::ExtendedColorType::Rgba8,
        )
        .map_err(|_| INVALID)?;
    if output.len() > 4_400_000 {
        return Err(LARGE.into());
    }
    Ok(
        json!({"path":path,"size":bytes.len(),"width":width,"height":height,"previewWidth":frame.width(),"previewHeight":frame.height(),"png":BASE64_STANDARD.encode(output)}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::symlink};

    #[test]
    fn only_clean_pixels_from_one_small_approved_file_are_returned() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let mut encoded = Cursor::new(Vec::new());
        let sample = DynamicImage::new_rgb8(2048, 128);
        sample.write_to(&mut encoded, ImageFormat::Png).unwrap();
        let mut raw = encoded.into_inner();
        raw.extend_from_slice(b"private suffix");
        fs::write(root.join("view.PNG"), &raw).unwrap();
        let preview = image(root, "view.PNG").unwrap();
        assert_eq!(preview["width"], 2048);
        assert_eq!(preview["height"], 128);
        let data = BASE64_STANDARD
            .decode(preview["png"].as_str().unwrap())
            .unwrap();
        assert!(!data.ends_with(b"private suffix"));
        let decoded = image::load_from_memory(&data).unwrap();
        assert_eq!(decoded.width(), 1024);
        assert_eq!(decoded.height(), 64);
        for name in [".hidden.png", "secret.png", "misleading.jpg", "test.svg"] {
            fs::write(root.join(name), &raw).unwrap();
            assert!(image(root, name).is_err());
        }
        symlink("view.PNG", root.join("linked.png")).unwrap();
        assert!(image(root, "linked.png").is_err());
        fs::write(root.join("bad.png"), b"<svg />").unwrap();
        assert!(image(root, "bad.png").is_err());
        fs::write(root.join("bad.png"), vec![0; MAX_BYTES as usize + 1]).unwrap();
        assert_eq!(image(root, "bad.png").unwrap_err(), LARGE);
        DynamicImage::new_rgb8(MAX_EDGE + 1, 1)
            .save(root.join("long.png"))
            .unwrap();
        assert!(image(root, "long.png").is_err());
    }

    #[test]
    fn common_rasters_become_static_png_previews() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["image.jpg", "image.webp", "image.gif"] {
            DynamicImage::new_rgb8(8, 6)
                .save(dir.path().join(name))
                .unwrap();
            let value = image(dir.path(), name).unwrap();
            assert_eq!(value["width"], 8);
            let decoded = BASE64_STANDARD
                .decode(value["png"].as_str().unwrap())
                .unwrap();
            assert_eq!(image::guess_format(&decoded).unwrap(), ImageFormat::Png);
        }
    }
}
