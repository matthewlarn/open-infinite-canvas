import { useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { CanvasEngine, Participant } from "open-infinite-canvas";
import { EngineContext } from "./InfiniteCanvas.js";

/** What {@link usePresence} returns. */
export type PresenceState = {
  /** The presence list in force. Empty when there is none. */
  participants: Participant[];
  /** The id of the participant the camera follows, or null. */
  following: string | null;
  /** Follows a participant, or stops with null. See `engine.follow`. */
  follow: (id: string | null) => void;
};

/** One participant, as {@link PresenceList} hands it to the host. Plain data and two functions. */
export type PresenceItem = Participant & {
  /** The names of the frames the participant works on, in order. */
  frameNames: string[];
  /** True while the camera follows this participant. */
  following: boolean;
  /** Follows this participant. */
  follow: () => void;
  /** Follows this participant, or stops following if the camera already does. */
  toggle: () => void;
};

const NONE: Participant[] = [];

/**
 * The presence list and who the camera follows, kept up to date. Inside {@link InfiniteCanvas} it uses that canvas's
 * engine. Outside, for example in a side panel, pass the engine `onReady` gave you. With no engine it is empty.
 */
export function usePresence(engine?: CanvasEngine | null): PresenceState {
  const near = useContext(EngineContext);
  const e = engine ?? near;
  const [participants, setParticipants] = useState<Participant[]>(() => e?.getPresence() ?? NONE);
  const [following, setFollowing] = useState<string | null>(() => e?.getFollowing() ?? null);
  useEffect(() => {
    if (!e) {
      setParticipants(NONE);
      setFollowing(null);
      return;
    }
    setParticipants(e.getPresence());
    setFollowing(e.getFollowing());
    const offPresence = e.onPresenceChange((list) => setParticipants(list));
    const offFollow = e.onFollowChange((id) => setFollowing(id));
    return () => {
      offPresence();
      offFollow();
    };
  }, [e]);
  return useMemo(() => ({ participants, following, follow: (id: string | null) => void e?.follow(id) }), [participants, following, e]);
}

/** The participants as {@link PresenceItem}s, with frame names and follow functions. What {@link PresenceList} renders from. */
export function usePresenceList(engine?: CanvasEngine | null): PresenceItem[] {
  const near = useContext(EngineContext);
  const e = engine ?? near;
  const { participants, following, follow } = usePresence(e);
  return useMemo(
    () =>
      participants.map((p) => ({
        ...p,
        frameNames: (p.frameIds ?? []).map((id) => e?.get(id)?.name ?? id),
        following: following === p.id,
        follow: () => follow(p.id),
        toggle: () => follow(following === p.id ? null : p.id),
      })),
    [participants, following, follow, e],
  );
}

/** Props for {@link PresenceList}. */
export type PresenceListProps = {
  /** The engine, when the list is rendered outside {@link InfiniteCanvas}. */
  engine?: CanvasEngine | null;
  /** Renders the list. The library renders nothing of its own, so the host chooses the markup, the style and the controls. */
  children: (items: PresenceItem[]) => ReactNode;
};

/**
 * A headless list of the people and agents at work. It hands the host plain data and follow functions and renders
 * nothing itself. Give the first follow button to `presenceControl` on the canvas, and the P key reaches it.
 *
 * @example
 * <PresenceList engine={engine}>
 *   {(items) => (
 *     <ul>
 *       {items.map((p) => (
 *         <li key={p.id}>
 *           <button type="button" aria-pressed={p.following} onClick={p.toggle}>Follow {p.label}</button>
 *         </li>
 *       ))}
 *     </ul>
 *   )}
 * </PresenceList>
 */
export function PresenceList({ engine, children }: PresenceListProps) {
  return <>{children(usePresenceList(engine))}</>;
}
