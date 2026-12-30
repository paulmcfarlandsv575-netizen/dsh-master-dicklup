#!/usr/bin/env node
import { migrateLegacy, defaultPaths, type MigrationReport } from './migrate.ts';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
export interface CliArgs {
    source?: string;
    target?: string;
    apply: boolean;
    dryRun: boolean;
    allowUpstreamSource: boolean;
    includeBackups: boolean;
    includeHeavy: boolean;
    json: boolean;
    help: boolean;
}
export function parseArgs(argv: string[]): CliArgs {
    const a: CliArgs = { apply: false, dryRun: false, allowUpstreamSource: false, includeBackups: false, includeHeavy: false, json: false, help: false };
    for (let i = 0; i < argv.length; i++) {
        const t = argv[i]!;
        switch (t) {
            case '--source':
            case '--from':
                a.source = argv[++i];
                break;
            case '--target':
            case '--to':
                a.target = argv[++i];
                break;
            case '--apply':
            case '--confirm':
                a.apply = true;
                break;
            case '--dry-run':
                a.dryRun = true;
                break;
            case '--allow-upstream-source':
                a.allowUpstreamSource = true;
                break;
            case '--include-backups':
                a.includeBackups = true;
                break;
            case '--include-heavy':
                a.includeHeavy = true;
                break;
            case '--json':
                a.json = true;
                break;
            case '-h':
            case '--help':
                a.help = true;
                break;
            default: throw new Error(`未知参数: ${t}（--help 查看用法）`);
        }
    }
    return a;
}
export function usage(): string {
    return [
        'dsh-master-dicklup-migrate — 迪乐普总管旧状态目录迁移（只搬库，不自动触发）',
        '',
        '用法:',
        '  dsh-master-dicklup-migrate [选项]',
        '',
        '选项:',
        '  --source, --from <dir>    旧状态目录（默认 $DSH_HOME/dsh-master）',
        '  --target, --to <dir>      新状态目录（默认 $DSH_HOME/dsh-master-dicklup）',
        '  --dry-run                 只读预检（默认行为）',
        '  --apply, --confirm        校验通过后落位到目标目录（不可与 --dry-run 同用）',
        '  --allow-upstream-source   来源被识别为上游 dsh-master 数据时仍允许迁移（默认拒绝）',
        '  --include-backups         额外原样复制旧 backups/（默认不复制）',
        '  --include-heavy           额外原样复制旧 heavy/（默认不复制）',
        '  --json                    输出 JSON 报告',
        '  -h, --help                显示本帮助',
        '',
        '说明: 只复制、不移动、不删旧目录；.lock 与临时/备份文件不复制；库用 SQLite VACUUM INTO 生成一致快照并校验',
        'integrity_check=ok 与逐表行数；成功后写 <target>/.migration.json。旧目录保留作回退。',
        '',
    ].join('\n');
}
function human(r: MigrationReport): string {
    const lines: string[] = [];
    lines.push(`迁移结果: ${r.status}${r.ok ? '' : '（未完成）'}`);
    lines.push(`  来源: ${r.source}${r.source_package ? ` [${r.source_package}]` : ''}`);
    lines.push(`  目标: ${r.target}`);
    if (r.reason)
        lines.push(`  原因: ${r.reason}`);
    if (r.error)
        lines.push(`  错误: ${r.error}`);
    if (r.dbs.length) {
        lines.push(`  库: ${r.dbs.length} 个，共 ${r.total_bytes} 字节；schema 版本 ${r.source_schema_versions.join(', ')}`);
        for (const d of r.dbs)
            lines.push(`    - ${d.rel}: tables=${d.table_count} rows=${d.row_total} user_version=${d.user_version} integrity=${d.integrity} bytes=${d.bytes}`);
    }
    if (r.docs)
        lines.push(`  状态级 docs: files=${r.docs.files} bytes=${r.docs.bytes} tree=${r.docs.tree_sha256}`);
    if (r.project_docs.length) {
        lines.push(`  项目 docs: ${r.project_docs.length} 个项目`);
        for (const p of r.project_docs)
            lines.push(`    - ${p.project_id}: ${p.exists ? `files=${p.files} bytes=${p.bytes} tree=${p.tree_sha256}` : '旧 docs 不存在，跳过'}`);
    }
    if (r.excluded.length)
        lines.push(`  未搬/排除: ${r.excluded.map(e => `${e.path}（${e.reason}）`).join('；')}`);
    if (r.applied)
        lines.push(`  已落位；标记文件: ${r.marker}`);
    if (!r.applied && r.ok && r.status === 'dry-run-ok')
        lines.push('  这是只读预检，未写入目标目录；确认无误后加 --apply 执行。');
    return lines.join('\n') + '\n';
}
export function main(argv: string[] = process.argv.slice(2), env: NodeJS.ProcessEnv = process.env): number {
    let args: CliArgs;
    try {
        args = parseArgs(argv);
    }
    catch (e) {
        process.stderr.write(`${(e as Error).message}\n`);
        return 2;
    }
    if (args.help) {
        process.stdout.write(usage());
        return 0;
    }
    if (args.apply && args.dryRun) {
        process.stderr.write('--apply/--confirm 不能与 --dry-run 同用\n');
        return 2;
    }
    const defaults = defaultPaths(env);
    const report = migrateLegacy({
        source: args.source ?? defaults.source,
        target: args.target ?? defaults.target,
        apply: args.apply && !args.dryRun,
        allowUpstreamSource: args.allowUpstreamSource,
        includeBackups: args.includeBackups,
        includeHeavy: args.includeHeavy,
    });
    process.stdout.write(args.json ? `${JSON.stringify(report, null, 2)}\n` : human(report));
    if (report.status === 'failed')
        return 1;
    if (report.status === 'refused')
        return 2;
    return 0;
}
const isDirectRun = (() => {
    try {
        return process.argv[1] !== undefined && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
    }
    catch {
        return false;
    }
})();
if (isDirectRun)
    process.exitCode = main();
