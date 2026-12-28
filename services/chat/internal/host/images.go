package host

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"image/jpeg"

	"github.com/jackc/pgx/v5"
)

// The canvas exporter emits a single baseline scan without application data.
func baseline(data []byte) bool {
	if len(data) < 4 || data[0] != 0xff || data[1] != 0xd8 || data[len(data)-2] != 0xff || data[len(data)-1] != 0xd9 {
		return false
	}
	b := data[2 : len(data)-2]
	frame := false
	for len(b) >= 4 && b[0] == 0xff {
		tag := b[1]
		n := int(binary.BigEndian.Uint16(b[2:4]))
		if n < 2 || n+2 > len(b) {
			return false
		}
		b = b[n+2:]
		switch tag {
		case 0xc0:
			if frame {
				return false
			}
			frame = true
		case 0xc4, 0xdb, 0xdd:
		case 0xda:
			if !frame || len(b) == 0 {
				return false
			}
			for i, c := range b {
				if c == 0xff && (i == len(b)-1 || (b[i+1] != 0 && (b[i+1] < 0xd0 || b[i+1] > 0xd7))) {
					return false
				}
			}
			return true
		default:
			return false
		}
	}
	return false
}

func validImages(images []string) bool {
	const limit = 512 * 1024
	if len(images) == 0 || len(images) > 2 {
		return false
	}
	for _, image := range images {
		if len(image) > base64.StdEncoding.EncodedLen(limit) {
			return false
		}
		data, err := base64.StdEncoding.Strict().DecodeString(image)
		if err != nil || len(data) > limit || base64.StdEncoding.EncodedLen(len(data)) != len(image) || !baseline(data) {
			return false
		}
		cfg, err := jpeg.DecodeConfig(bytes.NewReader(data))
		if err != nil || cfg.Width < 1 || cfg.Width > 1600 || cfg.Height < 1 || cfg.Height > 1600 {
			return false
		}
		if _, err = jpeg.Decode(bytes.NewReader(data)); err != nil {
			return false
		}
	}
	return true
}

func (t txProject) images(ctx context.Context, id string) (json.RawMessage, error) {
	if !uuid.MatchString(id) {
		return nil, invalid
	}
	var data json.RawMessage
	err := t.QueryRow(ctx, `SELECT i.payload FROM chat_turn_meta m JOIN chat_turn_images i
     ON i.project=m.project AND i.batch=m.batch
     WHERE m.project=$1 AND m.turn=$2 AND m.image_count>0`, t.project, id).Scan(&data)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, missing
	}
	return data, err
}
