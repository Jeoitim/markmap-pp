import type { GitProviderId } from './types'

export interface ProviderIconProps {
  provider: GitProviderId
  size?: number
  className?: string
  title?: string
}

/**
 * Monochrome (`currentColor`) vector brand & workspace icons for supported Git providers.
 * Designed for crisp optical balance across light, dark, and community themes from 14px–24px.
 */
export function ProviderIcon({ provider, size = 16, className, title }: ProviderIconProps) {
  const accessibilityProps = title
    ? { role: 'img' as const, 'aria-label': title }
    : { 'aria-hidden': true as const }
  const classes = className ? `git-provider-icon ${className}` : 'git-provider-icon'

  if (provider === 'github') {
    return (
      <svg
        className={classes}
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="currentColor"
        {...accessibilityProps}
      >
        <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z" />
      </svg>
    )
  }

  if (provider === 'gitee') {
    return (
      <svg
        className={classes}
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="currentColor"
        {...accessibilityProps}
      >
        <g transform="translate(2 2) scale(0.833333)">
          <path d="M11.984 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.016 0zm6.09 5.333c.328 0 .593.266.592.593v1.482a.594.594 0 0 1-.593.592H9.777c-.982 0-1.778.796-1.778 1.778v5.63c0 .327.266.592.593.592h5.63c.982 0 1.778-.796 1.778-1.778v-.296a.593.593 0 0 0-.592-.593h-4.15a.592.592 0 0 1-.592-.592v-1.482a.593.593 0 0 1 .593-.592h6.815c.327 0 .593.265.593.592v3.408a4 4 0 0 1-4 4H5.926a.593.593 0 0 1-.593-.593V9.778a4.444 4.444 0 0 1 4.445-4.444h8.296Z" />
        </g>
      </svg>
    )
  }

  if (provider === 'atomgit') {
    return (
      <svg
        className={classes}
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        {...accessibilityProps}
      >
        <ellipse cx="12" cy="12" rx="9.4" ry="3.9" />
        <ellipse cx="12" cy="12" rx="9.4" ry="3.9" transform="rotate(60 12 12)" />
        <ellipse cx="12" cy="12" rx="9.4" ry="3.9" transform="rotate(120 12 12)" />
        <circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none" />
      </svg>
    )
  }

  // local-git: folder + embedded Git branch motif
  return (
    <svg
      className={classes}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...accessibilityProps}
    >
      <path d="M3 7.2V6a2 2 0 0 1 2-2h4.2l2 2H19a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
      <circle cx="9.2" cy="11.2" r="1.15" fill="currentColor" stroke="none" />
      <circle cx="9.2" cy="16.2" r="1.15" fill="currentColor" stroke="none" />
      <circle cx="15" cy="13.2" r="1.15" fill="currentColor" stroke="none" />
      <path d="M9.2 12.4v2.6M9.2 16.2c0-1.8 1.2-3 3.1-3h1.6" strokeWidth="1.6" />
    </svg>
  )
}
