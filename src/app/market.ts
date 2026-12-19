import { useStores } from './store-context';

// A device paired read-only, or an operator the shop does not let manage the market, only looks.
export function useMarketManage(): boolean {
	const { active } = useStores();
	return !!active?.scopes?.includes('write') && active?.permissions?.market?.manage !== false;
}
