// A little drawing that keeps drawing itself. The page shows the same one from index.html, which has its styles, until the app is there.
export const Doodle = () => (
  <svg className="doodle" viewBox="0 0 220 80" width="180" aria-hidden="true">
    <path pathLength="1" d="M8 14c22-4 44-4 62-1 3 18 3 36 0 54-20 3-42 3-61 0-3-18-4-36-1-53" />
    <path pathLength="1" d="M82 41c18-5 36-4 54 0m-13-10c6 3 10 7 13 10-4 4-8 7-14 10" />
    <path pathLength="1" d="M182 10c19 0 31 13 31 31 0 17-14 30-32 29-18 0-31-13-31-30 0-18 14-31 33-30" />
  </svg>
);
export const Loading = ({ text = "Loading…" }: { text?: string }) => <div className="loading" role="status"><Doodle /><p>{text}</p></div>;

/** Empty cards while a list of boards is on its way */
export const GhostSheets = () => [0, 1, 2, 3, 4, 5].map((n) => (
  <li key={n} className="ghost-sheet" aria-hidden="true"><span className="sheet"><Doodle /></span><i /><i /></li>
));
