import light from '../../../assets/brand/vibeone-stacked-mark.svg'
import dark from '../../../assets/brand/vibeone-stacked-mark-dark.svg'

export function Brand() {
  return (
    <span className="brand-signature" role="img" aria-label="VibeOne">
      <img className="mark-light" src={light} alt="" />
      <img className="mark-dark" src={dark} alt="" />
      <strong>
        Vibe<b>One</b>
      </strong>
    </span>
  )
}
