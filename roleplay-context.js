// Only host-selected cards authorize an additional private roleplay viewpoint.
export function hostRoleplayNames(ctx = {}, generationType = '') {
    if (generationType === 'impersonate') return [];
    const characters = Array.isArray(ctx.characters) ? ctx.characters : [];
    const active = ctx.characterId !== undefined && ctx.characterId !== null ? characters[ctx.characterId] : null;
    if (!active) return [];
    if (ctx.groupId !== undefined && ctx.groupId !== null && ctx.groupId !== '') {
        const group = (Array.isArray(ctx.groups) ? ctx.groups : []).find(group => String(group?.id) === String(ctx.groupId));
        const member = active.avatar;
        if (!member || !group?.members?.includes(member) || group.disabled_members?.includes(member)) return [];
    }
    const name = active.name ?? active.data?.name;
    return typeof name === 'string' && name.trim() ? [name.trim()] : [];
}
