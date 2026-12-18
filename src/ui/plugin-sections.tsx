import { Link } from 'react-router-dom';
import type { PluginSection } from '../core';
import { Icon } from './icons';

const TONE = { neutral: 'neutral', success: 'ok', warning: 'warn', danger: 'crit' } as const;
const PATH = { customer: 'customers', order: 'orders', product: 'products' } as const;

// What the plugins of the shop say of a record: what went out for an order, the pieces of a product.
export function PluginSections({ sections }: { sections?: PluginSection[] }) {
	return (
		<>
			{(sections ?? []).map((s) => (
				<div key={s.key} className="hk-card hk-card--pad">
					<span className="hk-muted">{s.title}</span>
					{s.rows.map((r, i) => {
						const body = (
							<>
								<div className="hk-row-grow">
									<span className="hk-row-title hk-wrap">{r.label}</span>
									<span className="hk-row-sub">{r.url && !r.ref ? <a href={r.url} target="_blank" rel="noreferrer">{r.value || r.url}</a> : r.value}</span>
								</div>
								{r.badge && <span className={`hk-status hk-status--${TONE[r.badge.tone] ?? 'neutral'}`}>{r.badge.text}</span>}
							</>
						);
						// The row is about that record (a customer, an order...): all of it opens it.
						return r.ref && PATH[r.ref.type]
							? <Link key={i} to={`/${PATH[r.ref.type]}/${r.ref.id}`} className="hk-row">{body}<Icon name="chevron" size={16} /></Link>
							: <div key={i} className="hk-row">{body}</div>;
					})}
				</div>
			))}
		</>
	);
}
