import { MockValidationError } from '../errors';
import type { MockUser, MockWorldData } from './types';
import { MOCK_WORLD_FORMAT } from './types';

export const DEFAULT_MOCK_BOT_UIN = 1234567890;
export const DEFAULT_MOCK_BOT_NICKNAME = 'MockBot';
/** Every join and creation in the seed shares this instant (2026-01-01T00:00:00Z). */
export const MOCK_SEED_EPOCH = 1767225600;
/** Generated users take the first free ids at or above this base. */
export const GENERATED_UIN_BASE = 21000;
const UIN_LIMIT = 100000;

export interface MockSeedOptions {
    botUin?: number;
    /** Seed message times are placed relative to this Unix-seconds instant. */
    now?: number;
}

function user(
    uin: number,
    nickname: string,
    extra: Partial<Omit<MockUser, 'uin' | 'nickname'>> = {},
): MockUser {
    return {
        uin,
        nickname,
        remark: '',
        sex: 'unknown',
        age: 0,
        sign: '',
        level: 1,
        isFriend: false,
        ...extra,
    };
}

/** The default world: a bot with three friends and two groups of contrasting roles. */
export function createSeedData(options: MockSeedOptions = {}): MockWorldData {
    const botUin = options.botUin ?? DEFAULT_MOCK_BOT_UIN;
    const now = options.now ?? Math.floor(Date.now() / 1000);

    if (!/^\d{5,10}$/.test(String(botUin))) {
        throw new MockValidationError(`mock bot QQ 号必须是 5～10 位数字：${botUin}`);
    }

    const users: MockUser[] = [
        user(botUin, DEFAULT_MOCK_BOT_NICKNAME, {
            sex: 'unknown',
            sign: 'SnowLuma mock 账号',
            level: 64,
        }),
        user(20001, '夜雨声烦', {
            sex: 'male',
            age: 24,
            sign: '保持热爱，奔赴山海',
            level: 32,
            isFriend: true,
        }),
        user(20002, '青衫客', {
            sex: 'male',
            age: 27,
            sign: 'coding & coffee',
            level: 45,
            isFriend: true,
        }),
        user(20003, 'Luna', {
            sex: 'female',
            age: 21,
            sign: 'gz ui designer ✨',
            level: 18,
            isFriend: true,
        }),
        user(20004, '大橘为重', { sex: 'male', age: 19, sign: '今天也要加油鸭', level: 9 }),
        user(20005, '咸鱼喵', { sex: 'female', age: 22, sign: '躺平中…', level: 12 }),
        user(20006, '路人甲', { sign: '此人很懒什么都没有留下', level: 3 }),
    ];

    const member = (uin: number, role: 'owner' | 'admin' | 'member', card = '') => ({
        uin,
        role,
        card,
        title: '',
        joinTime: MOCK_SEED_EPOCH,
        shutUpUntil: 0,
    });

    const groups: MockWorldData['groups'] = [
        {
            groupId: 30001,
            name: '摸鱼研究所',
            ownerUin: 20001,
            announcement: '欢迎来到摸鱼研究所，请友善交流。',
            description: 'bot 是普通成员的群，用于测试权限不足的场景。',
            allMutedUntil: 0,
            remark: '',
            createTime: MOCK_SEED_EPOCH - 86400 * 30,
            memberMax: 200,
            members: [
                member(20001, 'owner'),
                member(20002, 'admin'),
                member(botUin, 'member'),
                member(20003, 'member', '月亮'),
                member(20004, 'member'),
            ],
        },
        {
            groupId: 30002,
            name: 'Bot 调试群',
            ownerUin: botUin,
            announcement: '',
            description: 'bot 是群主的群，用于测试群管理动作。',
            allMutedUntil: 0,
            remark: '',
            createTime: MOCK_SEED_EPOCH - 86400 * 7,
            memberMax: 500,
            members: [member(botUin, 'owner'), member(20001, 'admin'), member(20005, 'member')],
        },
    ];

    const messages: MockWorldData['messages'] = [
        {
            id: 'm1',
            n: 1,
            scope: 'group',
            groupId: 30001,
            authorUin: 20001,
            time: now - 3600,
            msgSeq: 1,
            msgId: 0x5a5a_0001,
            elements: [{ type: 'text', text: '大家下午好，新人报道请多多关照～' }],
            recalled: false,
            reactions: [],
            essence: false,
        },
        {
            id: 'm2',
            n: 2,
            scope: 'group',
            groupId: 30002,
            authorUin: 20005,
            time: now - 1800,
            msgSeq: 1,
            msgId: 0x5a5a_0002,
            elements: [{ type: 'text', text: '群主好，这个群是拿来调试的吗？' }],
            recalled: false,
            reactions: [],
            essence: false,
        },
        {
            id: 'm3',
            n: 3,
            scope: 'private',
            peerUin: 20001,
            authorUin: 20001,
            time: now - 900,
            msgSeq: 1,
            ntMsgSeq: 1,
            clientSeq: 1,
            msgId: 0x5a5a_0003,
            elements: [{ type: 'text', text: '你好，我是测试用户 20001，这是一条历史消息。' }],
            recalled: false,
            reactions: [],
            essence: false,
        },
    ];

    return {
        format: MOCK_WORLD_FORMAT,
        botUin,
        users,
        groups,
        messages,
        systemLines: [],
        requests: [],
        media: [],
        counters: {
            groupSeq: { '30001': 1, '30002': 1 },
            privateNtSeq: { '20001': 1 },
            senderMsgSeq: { '20001': 1 },
            senderClientSeq: { '20001': 1 },
            entry: 3,
            request: 0,
        },
    };
}

// ── Batch user generation ────────────────────────────────────────────────────

export interface GenerateUsersOptions {
    count: number;
    /** Deterministic nickname/attribute source. */
    seed: string;
    /** Mark every generated user as a friend of the bot. */
    friend?: boolean;
}

const ADJECTIVES = [
    '夜',
    '青',
    '咸',
    '大',
    '小',
    '软',
    '冰',
    '暖',
    '懒',
    '喵',
    '星',
    '月',
    '清',
    '细',
    '流',
    '海',
    '布',
    '奶',
    '芝',
    '柚',
];
const NOUNS = [
    '熊',
    '糖',
    '汽水',
    '面包',
    '星星',
    '月亮',
    '清风',
    '细雨',
    '流云',
    '柚子',
    '桃子',
    '栗子',
    '海盐',
    '布丁',
    '奶油',
    '芝士',
    '橘子',
    '月亮饼',
    '猫',
    '企鹅',
];
const SIGNS = [
    '保持热爱，奔赴山海',
    'gz ui designer ✨',
    '躺平中…',
    'coding & coffee',
    '此人很懒什么都没有留下',
    '🌟 星河长明',
    '别烦我，在改 bug',
    '今天也要加油鸭',
    '',
];
const SEXES = ['male', 'female', 'unknown'] as const;

function hashSeed(seed: string): number {
    let h = 1779033703 ^ seed.length;

    for (let i = 0; i < seed.length; i += 1) {
        h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
        h = (h << 13) | (h >>> 19);
    }

    return h >>> 0;
}

function mulberry32(state: number): () => number {
    let a = state;

    return () => {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function pick<T>(random: () => number, items: readonly T[]): T {
    return items[Math.floor(random() * items.length)]!;
}

/**
 * Build `count` users with ids that do not collide with `existing`. Pure:
 * callers hand the result to the world. Throws when the id space is exhausted.
 */
export function generateUsers(
    existing: Iterable<number>,
    options: GenerateUsersOptions,
): MockUser[] {
    if (!Number.isSafeInteger(options.count) || options.count <= 0 || options.count > 5000) {
        throw new MockValidationError('生成数量必须是 1～5000 的整数');
    }

    const taken = new Set(existing);
    const random = mulberry32(hashSeed(options.seed));
    const users: MockUser[] = [];

    for (
        let candidate = GENERATED_UIN_BASE;
        candidate < UIN_LIMIT && users.length < options.count;
    ) {
        // Walk the id space on a odd stride so consecutive seeds do not all share a prefix.
        candidate += 1 + Math.floor(random() * 3) * 2;

        if (candidate >= UIN_LIMIT || taken.has(candidate)) {
            continue;
        }

        taken.add(candidate);
        const style = Math.floor(random() * 5);
        const base = `${pick(random, ADJECTIVES)}${pick(random, NOUNS)}`;
        const nickname =
            style === 0
                ? `${base} ${Math.floor(random() * 90) + 10}`
                : style === 1
                  ? `${base}✨`
                  : style === 2
                    ? `[${pick(random, ADJECTIVES)}]${pick(random, NOUNS)}`
                    : style === 3
                      ? `${pick(random, ['🌟', '🐱', '🚀', '🍀', '🔥'])} ${base}`
                      : base;

        users.push(
            user(candidate, nickname, {
                sex: pick(random, SEXES),
                age: Math.floor(random() * 30) + 16,
                sign: pick(random, SIGNS),
                level: Math.floor(random() * 64) + 1,
                isFriend: options.friend === true,
            }),
        );
    }

    if (users.length !== options.count) {
        throw new MockValidationError(`可用 QQ 号不足：还需要 ${options.count - users.length} 个`);
    }

    return users;
}
