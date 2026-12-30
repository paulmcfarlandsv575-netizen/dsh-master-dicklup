import type { Prior } from 'dsh-master-devlog';
import { mentionsWord } from 'dsh-master-devlog';
export interface FilePush {
    files: string[];
    priors: Prior[];
}
export class FilePushGate {
    private readonly seen = new Map<string, string>();
    constructor(private readonly lookup: (file: string) => Prior[]) { }
    decide(session: string, targets: string[]): FilePush | undefined {
        const files: string[] = [];
        const priors = new Map<string, Prior>();
        for (const file of targets) {
            const found = this.lookup(file);
            if (!found.length)
                continue;
            const sig = found.map(p => p.slug).sort().join('|');
            const key = `${session}\u0000${file}`;
            if (this.seen.get(key) === sig)
                continue;
            this.seen.set(key, sig);
            files.push(file);
            for (const p of found)
                priors.set(p.slug, p);
        }
        return files.length ? { files, priors: [...priors.values()] } : undefined;
    }
}
export function topicPriors(priors: Prior[], text: string): Prior[] {
    const t = text.toLowerCase();
    return priors.filter(p => !mentionsWord(t, p.slug.toLowerCase(), /[a-z0-9-]/));
}
export const SCHEDULE_MARK = 'dsh-master-dicklup 的定时巡检保底';
export const isScheduleChangeNotice = (m: {
    kind?: string;
    text: string;
}): boolean => m.kind === 'schedule' && m.text.trimStart().startsWith('[SCHEDULE CHANGE]');
export const isSafetyNetDelivery = (m: {
    kind?: string;
    text: string;
}): boolean => m.kind === 'schedule' && !isScheduleChangeNotice(m) && m.text.includes(SCHEDULE_MARK);
export function scheduleStep(messages: Array<{
    kind?: string;
    form?: string;
    text: string;
}>, findings: number): 'skip' | 'enter' {
    const waking = messages.filter(m => m.form !== 'snapshot' && !isScheduleChangeNotice(m));
    if (!waking.length)
        return 'enter';
    const allSafetyNet = waking.every(isSafetyNetDelivery);
    return allSafetyNet && findings === 0 ? 'skip' : 'enter';
}
