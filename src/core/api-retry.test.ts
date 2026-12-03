import { describe, it, expect, vi } from 'vitest';
import { ApiClient } from './api';

const answer = (status: number, body: unknown = null) => ({ status, ok: status < 400, json: async () => body }) as unknown as Response;

describe('what is sent again', () => {
	it('never does twice what creates or does something', async () => {
		for (const call of [
			(c: ApiClient) => c.createProduct({ name: 'x' }), (c: ApiClient) => c.runMassAction(1, [2]),
			(c: ApiClient) => c.setOrderStatus(1, 'shipped', { notify: true }), (c: ApiClient) => c.createDiscount({} as never),
		]) {
			const fetchFn = vi.fn().mockResolvedValue(answer(504));
			await expect(call(new ApiClient('https://s.example', 't', fetchFn))).rejects.toThrow();
			expect(fetchFn).toHaveBeenCalledTimes(1);
		}
	});
	it('reads again when the answer is lost', async () => {
		const fetchFn = vi.fn().mockResolvedValueOnce(answer(502)).mockResolvedValue(answer(200, { data: { a: 1 }, error: null }));
		await new ApiClient('https://s.example', 't', fetchFn).getSettings();
		expect(fetchFn).toHaveBeenCalledTimes(2);
	});
	it('takes a record gone at the second try as deleted, not at the first', async () => {
		const gone = answer(404, { data: null, error: { code: 'not_found', message: 'x' } });
		const lost = vi.fn().mockRejectedValueOnce(new Error('lost')).mockResolvedValue(gone);
		await expect(new ApiClient('https://s.example', 't', lost).deleteProduct(3)).resolves.toBeTruthy();
		await expect(new ApiClient('https://s.example', 't', vi.fn().mockResolvedValue(gone)).deleteProduct(3)).rejects.toThrow();
	});
});
