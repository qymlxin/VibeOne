import { QRCodeSVG } from 'qrcode.react'

// Keep the encoder in its own chunk. The caller supplies only a clean origin.
export default function SiteQR({ address }: { address: string }) {
  return (
    <QRCodeSVG
      value={address}
      title="站点入口二维码"
      level="M"
      marginSize={4}
      size={196}
      bgColor="#ffffff"
      fgColor="#000000"
    />
  )
}
