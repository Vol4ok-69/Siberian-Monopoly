import { useContext } from 'react';
import stateContext from '../internal';
import './style/MarketPlace.css';

const MarketPlace = () => {
  const { socketFunctions, state, playerId } = useContext(stateContext);
  const { openMarket } = state.boardState;
  const items = Object.keys(openMarket);

  return (
    <section className="dashboard__market-place--container">
      <h1 className="dashboard__market-place__title">Открытый рынок:</h1>
      <div className="dashboard__market-place__scroll">
        <div className="dashboard__market-place__row dashboard__market-place__row--head">
          <span className="dashboard__market-place__subtitle">Продавец</span>
          <span className="dashboard__market-place__subtitle">Компания</span>
          <span className="dashboard__market-place__subtitle">Цена</span>
          <span className="dashboard__market-place__subtitle" aria-label="Действие" />
        </div>
        {state.loaded && items.length > 0 ? (
          items.map(item => (
            <div key={item} className="dashboard__market-place__row">
              <span className="dashboard__market-place__cell">{openMarket[Number(item)].sellerName}</span>
              <span className="dashboard__market-place__cell">{openMarket[Number(item)].tileName}</span>
              <span className="dashboard__market-place__cell">{`$${openMarket[Number(item)].price}`}</span>
              <span className="dashboard__market-place__buttons">
                {openMarket[Number(item)].seller === playerId
                  ? <button type="button" onClick={() => socketFunctions.removeSale(item)} className="dashboard__market-place__icon-x" aria-label="Снять с продажи">❌</button>
                  : <button type="button" onClick={() => socketFunctions.makeSale(item)} className="dashboard__market-place__icon-v" aria-label="Купить">✓</button>}
              </span>
            </div>
          ))
        ) : null}
      </div>
    </section>
  );
};

export default MarketPlace;
