// Phone-only icons, drawn the same way as theme/Icons.tsx (24 px grid, 1.5 px round strokes).
const Svg = ({ children }: { children: React.ReactNode }) => <svg viewBox="0 0 24 24" width="24" height="24" fill="none"
  stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;

/** The album wall (iPhone). */
export const WallIcon = () => <Svg><path d="M3.5 3.5h10v10h-10z" /><path d="M16.5 3.5h4v4h-4zM16.5 9.5h4v4h-4zM3.5 16.5h4v4h-4zM9.5 16.5h11v4h-11z" /></Svg>;

/** Where music plays (devices). */
export const DevicesIcon = () => <Svg><path d="M7 3.5h10v17H7z" /><path d="M11 17.5h2" /></Svg>;
