import { useEffect, useState } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { colorOf, type Person } from "./cursor";
import { Icon } from "./Icon";
import { Menu } from "./Menu";

const SHOWN = 3; // beside the list, which has everyone
const Face = ({ name, hue }: { name: string; hue: number }) => <span className="avatar" aria-hidden="true" style={{ background: colorOf(hue) }}>{[...name][0]?.toUpperCase()}</span>;

/** Who else is on the board. Click someone to follow them; the editor shows whom you follow and stops when you move by yourself. */
export function People({ xapi, me }: { xapi: ExcalidrawImperativeAPI; me?: { name: string; hue: number } }) {
  const [people, setPeople] = useState(() => xapi.getAppState().collaborators);
  const [following, setFollowing] = useState<string>();
  useEffect(() => xapi.onChange((_, s) => { setPeople(s.collaborators); setFollowing(s.userToFollow?.socketId); }), [xapi]);
  const others = [...people as unknown as Map<string, Person>].map(([id, p]) => ({ id, name: p.username?.trim() || "Guest", hue: p.hue }));
  if (!others.length) return null;
  const follow = ({ id, name }: { id: string; name: string }) => xapi.updateScene({ appState: { userToFollow: id === following ? null : { socketId: id as any, username: name } } });
  return (
    <div className="people">
      {others.slice(0, SHOWN).map((p) => (
        <button key={p.id} className="face" title={p.id === following ? `Stop following ${p.name}` : `Follow ${p.name}`} aria-label={`Follow ${p.name}`} aria-pressed={p.id === following} onClick={() => follow(p)}><Face {...p} /></button>
      ))}
      {others.length > SHOWN && <span className="more" aria-hidden="true">+{others.length - SHOWN}</span>}
      <Menu label="People on this board" trigger={<>{me ? <Face {...me} /> : <Icon name="people" />}<Icon name="expand" /></>}>
        <p className="hint">Click on a person to follow</p>
        {me && <div className="you"><Face {...me} /><span className="cut">{me.name}</span><span className="end">(You)</span></div>}
        {others.map((p) => (
          <button key={p.id} aria-pressed={p.id === following} onClick={() => follow(p)}><Face {...p} /><span className="cut">{p.name}</span>{p.id === following && <span className="end"><Icon name="eye" /></span>}</button>
        ))}
      </Menu>
    </div>
  );
}
