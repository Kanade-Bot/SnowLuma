import { useRef, useState } from 'react';
import { Download, RotateCcw, Upload } from 'lucide-react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useFlashMessage } from '@/hooks/use-flash-message';
import type { MockStore } from '@/hooks/use-mock-data';
import { downloadBlob, formatBytes } from '@/lib/utils';
import { FlashText, InlineError } from './mock-ui';
import { useMockAction } from './use-mock-action';
import { parseWorldFile, WORLD_IMPORT_MAX_BYTES, worldExportFilename } from './world-data';

interface WorldDataSectionProps {
    store: Pick<MockStore, 'refreshWorld'>;
    worldVersion: number;
}

interface PendingImport {
    name: string;
    size: number;
    data: unknown;
}

/** Export, import and the seeded reset of the whole mock world. */
export function WorldDataSection({ store, worldVersion }: WorldDataSectionProps) {
    const { api, run, busy, error, clearError } = useMockAction();
    const { msg, flash } = useFlashMessage();
    const fileRef = useRef<HTMLInputElement>(null);
    const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);
    const [resetting, setResetting] = useState(false);
    const [importError, setImportError] = useState<string | null>(null);

    const exportWorld = async () => {
        const filename = worldExportFilename();
        const result = await run(
            {
                title: '正在导出世界',
                successTitle: '世界已导出',
                successDetail: filename,
                errorTitle: '导出世界失败',
            },
            async () => {
                const data = await api.mock.exportWorld();

                if (typeof data !== 'object' || data === null || Array.isArray(data)) {
                    throw new Error('导出结果不是 JSON 对象，已取消下载');
                }

                const blob = new Blob([JSON.stringify(data, null, 2)], {
                    type: 'application/json',
                });
                downloadBlob(blob, filename);
            },
        );

        if (result.ok) {
            flash('ok', `已导出 ${filename}`);
        }
    };

    const onImportFile = async (file: File | undefined) => {
        setImportError(null);

        if (!file) {
            return;
        }

        if (file.size > WORLD_IMPORT_MAX_BYTES) {
            setImportError(`文件过大（上限 ${formatBytes(WORLD_IMPORT_MAX_BYTES, 0)}）`);
            return;
        }

        let text: string;

        try {
            text = await file.text();
        } catch (caught) {
            setImportError(
                `读取文件失败：${caught instanceof Error ? caught.message : String(caught)}`,
            );
            return;
        }

        const parsed = parseWorldFile(text);

        if (!parsed.ok) {
            setImportError(parsed.error);
            return;
        }

        setPendingImport({ name: file.name, size: file.size, data: parsed.value });
    };

    const importWorld = async (data: unknown) => {
        const result = await run(
            {
                title: '正在导入世界',
                successTitle: '世界已导入',
                successDetail: (response) => `版本 ${response.version}`,
                errorTitle: '导入世界失败',
            },
            async () => {
                const response = await api.mock.importWorld(data);
                await store.refreshWorld();
                return response;
            },
        );

        if (!result.ok) {
            setImportError(result.error);
            throw new Error(result.error);
        }

        flash('ok', '世界已导入');
    };

    const resetWorld = async () => {
        const result = await run(
            {
                title: '正在恢复种子数据',
                successTitle: '已恢复为初始种子数据',
                errorTitle: '恢复种子数据失败',
            },
            async () => {
                await api.mock.resetWorld();
                await store.refreshWorld();
            },
        );

        if (!result.ok) {
            throw new Error(result.error);
        }

        flash('ok', '已恢复为初始种子数据');
    };

    return (
        <Card>
            <CardHeader className="gap-1">
                <CardTitle className="text-[15px]">世界数据</CardTitle>
                <CardDescription className="text-[12px] leading-relaxed">
                    世界模型包含全部用户、群、成员、消息与请求。导出的 JSON
                    可以再导入；导入与恢复种子之前服务端会自动备份当前世界。
                </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
                <p className="text-xs text-muted-foreground tabular-nums">
                    当前世界版本：{worldVersion}
                </p>
                <input
                    ref={fileRef}
                    type="file"
                    accept="application/json,.json"
                    aria-label="选择要导入的世界文件"
                    className="hidden"
                    onChange={(event) => {
                        void onImportFile(event.target.files?.[0]);
                        event.target.value = '';
                    }}
                />
                <div className="flex flex-wrap items-center gap-2">
                    <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => void exportWorld()}
                    >
                        <Download className="size-4" /> 导出 JSON
                    </Button>
                    <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => fileRef.current?.click()}
                    >
                        <Upload className="size-4" /> 导入 JSON
                    </Button>
                    <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        className="text-destructive hover:text-destructive"
                        onClick={() => {
                            clearError();
                            setResetting(true);
                        }}
                    >
                        <RotateCcw className="size-4" /> 恢复种子数据
                    </Button>
                    <FlashText msg={msg} />
                </div>
                <InlineError error={importError ?? error} />

                <ConfirmDialog
                    open={pendingImport !== null}
                    onOpenChange={(open) => {
                        if (!open) {
                            setPendingImport(null);
                            setImportError(null);
                            clearError();
                        }
                    }}
                    title="导入世界"
                    description={
                        pendingImport && (
                            <>
                                将用 <b>{pendingImport.name}</b>（{formatBytes(pendingImport.size)}
                                ）替换当前的全部用户、群、消息与请求。 文件里的 bot QQ
                                号必须与当前运行的一致，否则会被拒绝。
                            </>
                        )
                    }
                    confirmText="导入"
                    destructive
                    onConfirm={async () => {
                        if (pendingImport) {
                            await importWorld(pendingImport.data);
                        }
                    }}
                />
                <ConfirmDialog
                    open={resetting}
                    onOpenChange={(open) => {
                        setResetting(open);

                        if (!open) {
                            clearError();
                        }
                    }}
                    title="恢复为初始种子数据"
                    description="将丢弃所有用户、群、消息与请求，恢复为初始种子数据。页面上无法撤销；服务端会先在 mock 主目录的 data/mock/backups 里自动备份当前世界。"
                    confirmText="恢复"
                    destructive
                    onConfirm={resetWorld}
                />
            </CardContent>
        </Card>
    );
}
