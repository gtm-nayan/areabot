// Home page: the computer and same-screen games are plain forms; online
// games need a room code (made here) or an invitation (read here).

import { $ } from '../game/dom.js';
import { newRoomCode, parseInvite, remoteUrl } from '../game/links.js';

$('createForm').addEventListener('submit', (e) => {
  e.preventDefault();
  location.href = remoteUrl(newRoomCode(), new FormData(e.target).get('board'));
});

$('joinForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const invite = parseInvite(String(new FormData(e.target).get('invite')));
  if (!invite) {
    $('joinMsg').textContent = 'That is not a game link or room code.';
    return;
  }
  location.href = remoteUrl(invite.room, invite.board);
});
