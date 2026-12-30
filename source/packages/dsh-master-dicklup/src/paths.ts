const END = "\\s`'\"（）：，。；、！？)\\]";
const PATH_RE = new RegExp(`(?:^|[\\s\`'"（(：:，,；、])(\\/(?:Users|tmp|private|var|opt|Volumes)\\/[^${END}]+?\\.[A-Za-z0-9]{1,8})(?=$|[${END},;:]|\\.(?:\\s|$))`, 'g');
export function findPaths(text: string, max = 8): string[] {
    const out = new Set<string>();
    for (const m of text.matchAll(PATH_RE))
        out.add(m[1]!);
    return [...out].slice(0, max);
}
