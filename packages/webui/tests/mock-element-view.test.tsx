import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// Static rendering has no router; a plain anchor stands in for the back link.
vi.mock('@tanstack/react-router', () => ({
    Link: ({
        to,
        children,
        className,
    }: {
        to: string;
        children: React.ReactNode;
        className?: string;
    }) => (
        <a href={to} className={className}>
            {children}
        </a>
    ),
}));
import { MockElementView } from '../src/components/mock/mock-elements';
import { ModeRestricted } from '../src/components/mode-restricted';

describe('MockElementView', () => {
    it('renders text, mentions, media links and unsupported labels', () => {
        const html = renderToStaticMarkup(
            <MockElementView
                elements={[
                    { type: 'text', text: 'hello & <bye>' },
                    { type: 'at', targetUin: 1234567890, text: '@MockBot ' },
                    { type: 'image', imageUrl: 'mock://media/abc' },
                    { type: 'record', url: 'mock://media/def', fileName: 'v.silk' },
                    {
                        type: 'file',
                        url: 'mock://media/ghi',
                        fileName: 'report.pdf',
                        fileSize: 2048,
                    },
                    { type: 'holography', foo: 'bar' },
                ]}
                missingMedia={[2, 3]}
            />,
        );

        expect(html).toContain('hello &amp; &lt;bye&gt;');
        expect(html).toContain('@MockBot');
        expect(html).toContain('图片文件已丢失');
        expect(html).not.toContain('src="/mock-media/abc"');
        expect(html).toContain('（文件已丢失）');
        expect(html).toContain('v.silk');
        expect(html).toContain('href="/mock-media/ghi"');
        expect(html).toContain('report.pdf');
        expect(html).toContain('2.0 KB');
        expect(html).toContain('未支持元素：holography');
        expect(html).not.toContain('未支持元素：未支持');
    });

    it('uses the quote renderer for reply elements', () => {
        const html = renderToStaticMarkup(
            <MockElementView
                elements={[{ type: 'reply', replySeq: 3, replyMessageId: 99 }]}
                renderQuote={() => <blockquote>quoted</blockquote>}
            />,
        );
        expect(html).toContain('<blockquote>quoted</blockquote>');
    });

    it('names an at target from the world when the segment carries no text', () => {
        const names = new Map([
            [20001, '夜雨声烦'],
            [1234567890, 'MockBot'],
        ]);
        const html = renderToStaticMarkup(
            <MockElementView
                elements={[
                    { type: 'at', targetUin: 20001 },
                    { type: 'at', targetUin: 0 },
                    { type: 'at', targetUin: 20006 },
                    { type: 'at', targetUin: 20001, text: '@群名片 ' },
                ]}
                resolveName={(uin) => names.get(uin)}
            />,
        );

        expect(html).toContain('>@夜雨声烦</span>');
        expect(html).toContain('>@全体成员</span>');
        expect(html).toContain('>@20006</span>');
        expect(html).toContain('>@群名片</span>');
    });
});

describe('ModeRestricted', () => {
    it('renders children when the runtime mode allows the page', () => {
        const html = renderToStaticMarkup(
            <ModeRestricted modes={['real', 'mock']} title="t" description="d">
                <p>content</p>
            </ModeRestricted>,
        );
        expect(html).toContain('<p>content</p>');
    });

    it('shows the explicit notice for a page outside its mode', () => {
        const html = renderToStaticMarkup(
            <ModeRestricted modes={['mock']} title="仅 mock" description="请开启 mock">
                <p>content</p>
            </ModeRestricted>,
        );
        expect(html).toContain('仅 mock');
        expect(html).toContain('请开启 mock');
        expect(html).toContain('返回总览');
        expect(html).not.toContain('<p>content</p>');
    });
});
