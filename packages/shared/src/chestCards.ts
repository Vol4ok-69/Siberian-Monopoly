import type { GameCard } from './types';

// Community Chest deck, adapted to this board's tile layout.
const chestCards: GameCard[] = [
  {
    message: 'Advance to GO and collect $200.',
    moveToTile: 0,
    reward: 200,
  },
  {
    message: 'Bank error in your favour. Collect $200.',
    reward: 200,
  },
  {
    message: "Doctor's fees. Pay $50.",
    penalty: 50,
  },
  {
    message: 'From the sale of stock you get $50.',
    reward: 50,
  },
  {
    message: 'Go directly to jail. Do not pass GO, do not collect $200.',
    goToJail: true,
  },
  {
    message: 'Your holiday fund matures. Receive $100.',
    reward: 100,
  },
  {
    message: 'Income tax refund. Collect $20.',
    reward: 20,
  },
  {
    message: 'It is your birthday. Collect $10 from every player.',
    collectFromEachPlayer: 10,
  },
  {
    message: 'Life insurance matures. Collect $100.',
    reward: 100,
  },
  {
    message: 'Pay hospital fees of $100.',
    penalty: 100,
  },
  {
    message: 'Pay school fees of $50.',
    penalty: 50,
  },
  {
    message: 'Receive $25 consultancy fee.',
    reward: 25,
  },
  {
    message: 'You have won second prize in a beauty contest. Collect $10.',
    reward: 10,
  },
  {
    message: 'You inherit $100.',
    reward: 100,
  },
  {
    message: 'Get out of jail free. Keep this card until needed.',
    getOutOfJailFree: true,
  },
];

export default chestCards;
