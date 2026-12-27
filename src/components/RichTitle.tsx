/** Task names may hold links and bold text. Built as elements, never as HTML. */
const token = /\[([^\]]+)\]\(((?:https?:\/\/|mailto:)[^)\s]+)\)|(https?:\/\/[^\s<>"]+)|\*\*([^*]+)\*\*|`([^`]+)`/g;

export function RichTitle({ text }: { text: string }) {
  const out: React.ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(token)) {
    out.push(text.slice(at, m.index));
    const [all, label, href, bare, bold, code] = m;
    if (href || bare) {
      out.push(
        <a key={m.index} className="link" href={href ?? bare} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>
          {label ?? bare.replace(/^https?:\/\/(www\.)?/, '').slice(0, 48)}
        </a>,
      );
    } else if (bold) out.push(<strong key={m.index}>{bold}</strong>);
    else if (code) out.push(<code key={m.index}>{code}</code>);
    else out.push(all);
    at = m.index + all.length;
  }
  out.push(text.slice(at));
  return <>{out}</>;
}
