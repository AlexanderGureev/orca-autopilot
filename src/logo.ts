// The geometry of docs/assets/logo.svg in the Autopilot repository. Only the hull follows the theme.
// The signal runs in the cut-outs, from the entry through both branches to the dot. At rest it is out of sight.
export const logo = `<svg class="logo" viewBox="0 0 64 64" fill="none" aria-hidden="true">
  <defs><mask id="dag-cutout" maskUnits="userSpaceOnUse" x="0" y="0" width="64" height="64">
    <rect width="64" height="64" fill="#fff"/>
    <g stroke="#000" stroke-width="4.2"><path d="M4 32H17.5"/><path d="M17.5 32L32 17.5L46.5 32L32 46.5Z"/><path d="M32 4V17.5"/><path d="M46.5 32H60"/></g>
    <circle cx="17.5" cy="32" r="5.1" fill="#000"/><circle cx="32" cy="17.5" r="5.1" fill="#000"/>
    <circle cx="32" cy="46.5" r="5.1" fill="#000"/><circle cx="46.5" cy="32" r="7.3" fill="#000"/>
  </mask></defs>
  <polygon points="18,6 46,6 58,18 58,46 46,58 18,58 6,46 6,18" fill="currentColor" mask="url(#dag-cutout)"/>
  <g class="signal" stroke="#ff5a26" stroke-width="4.2"><path pathLength="100" d="M6 32H17.5L32 17.5L46.5 32"/><path pathLength="100" d="M6 32H17.5L32 46.5L46.5 32"/></g>
  <circle class="ring" cx="46.5" cy="32" r="4.3" stroke="#ff5a26" stroke-width="2.4"/>
  <circle class="core" cx="46.5" cy="32" r="4.3" fill="#ff5a26"/>
</svg>`
