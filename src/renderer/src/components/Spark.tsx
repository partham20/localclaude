import { useId } from 'react'

// Photon's mark: the favicon rings with an entangled pair of particles (one filled, one hollow)
// on opposite sides. Used as the logo and, animated, as the working indicator.
// Sizes of 24px and below drop the inner ring and the dashed link so it stays crisp.
export function Spark({ size = 20, animate = false, className = '' }: { size?: number; animate?: boolean; className?: string }) {
  const id = useId().replace(/:/g, '')
  const full = size > 24
  return (
    <svg
      className={'spark-svg' + (animate ? ' animate' : '') + (className ? ' ' + className : '')}
      width={size}
      height={size}
      viewBox="0 0 64 64"
      aria-hidden
    >
      <mask id={'pm' + id}>
        <rect width="64" height="64" fill="#fff" />
        <circle cx={full ? 15.74 : 17.15} cy={full ? 48.26 : 46.85} r={full ? 2.4 : 2.9} fill="#000" />
      </mask>
      {full ? (
        <g mask={`url(#pm${id})`} fill="currentColor">
          <path d="M48.26 15.74L15.74 48.26" stroke="currentColor" strokeOpacity=".4" strokeWidth="1.6" strokeDasharray="2.2 3" />
          <circle cx="32" cy="32" r="14" fill="none" stroke="currentColor" strokeOpacity=".5" strokeWidth="3" />
          <circle cx="32" cy="32" r="23" fill="none" stroke="currentColor" strokeOpacity=".35" strokeWidth="3" />
          <circle cx="32" cy="32" r="6.5" />
          <circle cx="48.26" cy="15.74" r="4.6" />
          <circle cx="15.74" cy="48.26" r="4.8" />
        </g>
      ) : (
        <g mask={`url(#pm${id})`} fill="currentColor">
          <circle cx="32" cy="32" r="21" fill="none" stroke="currentColor" strokeOpacity=".45" strokeWidth="4.6" />
          <circle cx="32" cy="32" r="8.5" />
          <circle cx="46.85" cy="17.15" r="6" />
          <circle cx="17.15" cy="46.85" r="5.6" />
        </g>
      )}
    </svg>
  )
}
