export function hasRole(member, role) {
  return !!member && (member.roles || [member.role]).includes(role);
}
export function available(member) {
  return !!member && member.active !== false;
}
export function recipients(rules, owner, values, members, assigned = []) {
  const result = new Set();
  for (const rule of rules || []) {
    let ids;
    switch (rule.mode) {
      case 'creator':
        ids = [owner];
        break;
      case 'field':
        ids = [values[rule.value]];
        break;
      case 'user':
        ids = [rule.value];
        break;
      case 'role':
        ids = members.filter((p) => available(p) && hasRole(p, rule.value)).map((p) => p.id);
        break;
      case 'handlers':
        ids = assigned;
        break;
      default:
        ids = [];
    }
    for (const id of ids) if (members.some((p) => p.id === id && available(p))) result.add(id);
  }
  return [...result];
}
export function assignmentUsers(assignment, members) {
  if (!assignment) return [];
  const i = assignment.indexOf(':'),
    mode = assignment.slice(0, i),
    value = assignment.slice(i + 1);
  if (mode === 'role')
    return members.filter((p) => available(p) && hasRole(p, value)).map((p) => p.id);
  return mode === 'users' ? value.split(',') : mode === 'user' ? [value] : [];
}
export function businessTime(date = new Date()) {
  return new Date(new Date(date).getTime() + 8 * 3600000).toISOString().slice(0, 19);
}
export function dateCode(date) {
  return businessTime(date).slice(2, 10).replaceAll('-', '');
}
