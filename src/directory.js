// One signed-in workspace per browser document. Refresh after login or a member change.
export let people = [];
export function setDirectory(members) {
  people = members;
}
