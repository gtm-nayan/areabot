import { parseInvite, remoteUrl } from '../../game/links.ts';

/** Join a friend's game by its link or room code. */
export function JoinForm(props: { onError: (message: string) => void }) {
  const join = (e: SubmitEvent & { currentTarget: HTMLFormElement }) => {
    e.preventDefault();
    const invite = parseInvite(String(new FormData(e.currentTarget).get('invite')));
    if (invite) location.href = remoteUrl(invite.room, invite.board);
    else props.onError('That is not a game link or room code.');
  };
  return (
    <form class="join-form" onSubmit={join}>
      <input
        name="invite"
        type="text"
        placeholder="Paste an invite link or code"
        aria-label="Invite link or room code"
        autocomplete="off"
        spellcheck={false}
      />
      <button class="btn-secondary" type="submit">Join</button>
    </form>
  );
}
