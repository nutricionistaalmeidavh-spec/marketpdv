import {memo} from 'react';
import {Minus,Plus,Trash2,ShoppingBasket} from 'lucide-react';
import {ProductArt} from '../../components/ProductArt.tsx';
import {formatBRL} from '../../domain/money.ts';
import {lineSubtotal} from '../../domain/cart.ts';
import type {CartLine,Product} from '../../domain/types.ts';
type Qty=(id:string,qty:number)=>void;
const CartRow=memo(function CartRow({l,p,onQty}:{l:CartLine,p:Product,onQty:Qty}){return (<li className="item">
                      <div className="item-desc">
                        <ProductArt category={p.category} size={30} />
                        <div>
                          <strong>{p.name} {p.detail}</strong>
                          <small>{p.ean}</small>
                        </div>
                      </div>
                      <div className="stepper">
                        <button aria-label={`Diminuir ${p.name}`} onClick={()=>onQty(l.productId,Math.round((l.qty-(p.unit==='kg'?0.1:1))*1000)/1000)}><Minus size={12} /></button>
                        <span aria-live="polite">{l.qty}</span>
                        <button aria-label={`Aumentar ${p.name}`} onClick={()=>onQty(l.productId,Math.round((l.qty+(p.unit==='kg'?0.1:1))*1000)/1000)}><Plus size={12} /></button>
                      </div>
                      <span className="num">{formatBRL(p.price)}</span>
                      <strong className="num">{formatBRL(lineSubtotal(l, p))}</strong>
                      <button className="icon-btn danger" aria-label={`Remover ${p.name}`} onClick={()=>onQty(l.productId,0)}>
                        <Trash2 size={15} />
                      </button>
                    </li>);});
export const CartItems=memo(function CartItems({lines,catalog,onQty}:{lines:CartLine[],catalog:Map<string,Product>,onQty:Qty}){return (<div className="items">
            <div className="items-head">
              <span>Item</span><span>Qtd</span><span>Valor unit.</span><span>Subtotal</span><span />
            </div>
            {!lines.length ? (
              <div className="empty small">
                <ShoppingBasket size={26} />
                <p>Nenhum item na venda.<br />Bipe um código ou clique em <b>+</b> em um produto.</p>
              </div>
            ) : (
              <ul>
                {lines.map((l) => {
                  const p = catalog.get(l.productId);
                  if (!p) return null;
                  return (
                    <CartRow key={l.productId} l={l} p={p} onQty={onQty}/>
                  );
                })}
              </ul>
            )}
          </div>);});
