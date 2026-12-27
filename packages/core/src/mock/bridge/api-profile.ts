import type { ProfileApi } from '../../bridge/apis/profile';
import { MockValidationError } from '../errors';
import { nowSeconds } from '../world/guards';
import type { MockSex } from '../world/types';
import { mention, systemLine } from './api-support';
import type { MockApiHost } from './mock-api-hub';

/** OneBot `set_qq_profile` numbering: 0 male, 1 female, 2 unknown. */
const SEX_BY_CODE: Record<number, MockSex> = { 0: 'male', 1: 'female', 2: 'unknown' };

export function mockProfileApi(host: MockApiHost) {
    const { world } = host;
    const botUin = world.botUin;

    return {
        /** Recorded, not broadcast: no QQ event tells the account itself about its status. */
        async setOnlineStatus(status: number, extStatus = 0, batteryStatus = 100): Promise<void> {
            world.setBotStatus({ status, extStatus, batteryStatus, setTime: nowSeconds() });
        },

        async setProfile(nickname?: string, personalNote?: string, sex?: number): Promise<void> {
            if (nickname !== undefined && !nickname.trim()) {
                throw new MockValidationError('昵称不能为空');
            }

            if (sex !== undefined && !(sex in SEX_BY_CODE)) {
                throw new MockValidationError(`性别必须是 0（男）、1（女）或 2（未知）：${sex}`);
            }

            world.updateUser(botUin, {
                ...(nickname !== undefined ? { nickname: nickname.trim() } : {}),
                ...(personalNote !== undefined ? { sign: personalNote } : {}),
                ...(sex !== undefined ? { sex: SEX_BY_CODE[sex]! } : {}),
            });
        },

        async setInputStatus(userId: number, eventType: number): Promise<void> {
            world.requireUser(userId);
            const label =
                eventType === 3 ? '正在录音' : eventType === 1 ? '正在输入' : `状态 ${eventType}`;
            systemLine(
                host,
                { kind: 'private', peerUin: userId },
                `${mention(world, botUin)} 向 ${mention(world, userId)} 发送了「${label}」状态`,
            );
        },
    } satisfies Partial<ProfileApi>;
}
