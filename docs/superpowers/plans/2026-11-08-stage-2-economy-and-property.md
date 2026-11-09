# Stage 2: Server Game Economy and Property Management Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement authoritative server-side property purchasing, rent calculation across all 20 regular companies and 7 industries, monopoly detection, branch and headquarters construction/sale (with 100% refund), mortgage (50%) and redemption (55%), with multi-client synchronization and UI updates.

**Architecture:** Pure server game engine functions in `apps/server/src/game/property.ts` and `tiles.ts` hold all financial rules, validations, and state mutations. Socket handlers in `apps/server/src/socket/` call these functions and emit state updates to rooms. Client components in `apps/client/src/components/` display the confirmed state without performing independent financial logic.

**Tech Stack:** TypeScript, Node.js, Socket.IO, Vitest, React, Vite, Playwright.

**Spec:** `docs/Техническое_описание_локальной_настольной_игры.md` (v2.0) and user request for Stage 2.

## Global Constraints
- Single source of truth for tiles is `packages/shared/src/tileState.ts`.
- All monetary operations must be strictly server-authoritative and prevent negative balance from purchases.
- All 0-based cell indices (0..39) must remain intact.
- Regular companies are 20 tiles across 7 color industries.
- Branch and HQ construction applies only to regular companies (`tileType === 'normal'`).
- Headquarters is level 5 (5 branches max); cost to build HQ is 1 branch cost; selling HQ drops level to 4 and refunds 100% of 1 branch cost.
- Selling branches refunds 100% of construction cost (no 50% legacy penalty).
- Mortgage pays 50% of nominal price; redemption costs 55% of nominal price (`Math.ceil(price * 55 / 100)`).
- When property owner is jailed, rent is diverted (isolated recipient logic; Rest pot to be attached in Stage 3).
- Do not touch auction mechanics or special company mechanics (bookmaker bets, car rent, gamedev dice) on this stage.

## Review Focus
1. Double-purchase attempt on the same property: `canBuyProp` must be consumed atomically so a duplicate packet does not double-charge or corrupt ownership.
2. Even-building and even-selling rule: building must strictly require the target property to be at the group's minimum level, and selling must strictly require the target property to be at the group's maximum level.
3. Mortgaged group restrictions: no building can occur if any property in the group is mortgaged; no property in the group can be mortgaged if any property in the group still has branches.
4. Integer arithmetic for 55% redemption: must not suffer from IEEE-754 floating-point inaccuracies (e.g. $100 -> $55, $350 -> $193).
5. All buyable company types (`normal`, `bookmaker`, `car`, `gamedev`) can be purchased, owned, mortgaged, and unmortgaged, but only `normal` can be built on.

---

### Task 1: Authoritative Property Purchase in Engine & Sockets

**Files:**
- Modify: `apps/server/src/game/property.ts`
- Modify: `apps/server/src/game/tiles.ts`
- Modify: `apps/server/src/game/index.ts`
- Modify: `apps/server/src/socket/turn.ts`
- Test: `apps/server/src/economy.test.ts`

**Interfaces:**
- Produces: `buyProperty(state: GameState, playerId: string, tileID?: number): { success: boolean; error?: string }`

- [ ] **Step 1: Write the failing tests for purchasing in `apps/server/src/economy.test.ts`**
  - Test buying unowned normal property (deducts price, sets ownedProps, consumes canBuyProp).
  - Test buying bookmaker, car, gamedev properties.
  - Test insufficient balance prevents purchase.
  - Test already owned property cannot be bought.
  - Test duplicate purchase attempt fails idempotently.
  - Test unpurchasable tiles (Start, Tax, Jail, Rest, Chance) cannot be bought.
- [ ] **Step 2: Run test to verify it fails**
- [ ] **Step 3: Implement `buyProperty` in `apps/server/src/game/property.ts` and wire into `apps/server/src/socket/turn.ts` and `tiles.ts`**
  - Enable `checkOwned` in `resolveTile` for `bookmaker`, `car`, and `gamedev` so unowned tiles trigger `canBuyProp = true`.
- [ ] **Step 4: Run test to verify it passes**

---

### Task 2: Exact Rent Calculation & Jailed-Owner Routing

**Files:**
- Modify: `apps/server/src/game/property.ts`
- Modify: `apps/server/src/game/tiles.ts`
- Modify: `apps/server/src/game/index.ts`
- Test: `apps/server/src/economy.test.ts`

**Interfaces:**
- Produces: `streetRent(state: GameState, tileIndex: number, payingPlayerId?: string): number`
- Produces: `getRentRecipient(state: GameState, ownerId: string): Player | null`

- [ ] **Step 1: Write failing tests for rent and jailed-owner diversion in `apps/server/src/economy.test.ts`**
  - Verify all 20 regular companies match the exact rent table for base, monopoly, 1, 2, 3, 4 branches, and HQ (5).
  - Test rent is 0 if unowned, mortgaged, or landed on by owner.
  - Test rent payment transfers balance to owner when owner is free.
  - Test rent payment deducts from visitor but diverts from owner when owner is in jail (`isJail: true`).
- [ ] **Step 2: Run test to verify it fails**
- [ ] **Step 3: Implement rent calculations and jailed owner diversion in `property.ts` and `tiles.ts`**
- [ ] **Step 4: Run test to verify it passes**

---

### Task 3: Color Monopolies, Construction (Branches & HQ), and 100% Refund Selling

**Files:**
- Modify: `apps/server/src/game/property.ts`
- Test: `apps/server/src/economy.test.ts`
- Test: `apps/server/src/game.test.ts`

**Interfaces:**
- Produces: `ownsFullGroup(state: GameState, ownerId: string, color: string): boolean`
- Produces: `buildHouse(state: GameState, playerId: string, tileID: number): void`
- Produces: `sellHouse(state: GameState, playerId: string, tileID: number): void`

- [ ] **Step 1: Write failing tests for all 7 color groups, building levels 1..5, even-building, even-selling, and 100% refund**
  - Test monopoly dynamically updates when property ownership changes.
  - Test building requires full monopoly, non-mortgaged group, sufficient funds, and even-building.
  - Test building reaches level 5 (HQ) and rejects level 6.
  - Test selling branch refunds 100% of industry `houseCost`.
  - Test selling HQ drops level from 5 to 4 and refunds 100% of industry `houseCost`.
  - Test selling follows even-selling rule (only from group maximum).
- [ ] **Step 2: Run test to verify it fails**
- [ ] **Step 3: Update `sellHouse` to 100% refund and update Russian log messages in `property.ts`**
- [ ] **Step 4: Update `game.test.ts` sellHouse test expectations from 50% to 100% refund**
- [ ] **Step 5: Run tests to verify they pass**

---

### Task 4: Mortgage (50%) and Redemption (55%)

**Files:**
- Modify: `apps/server/src/game/property.ts`
- Test: `apps/server/src/economy.test.ts`

**Interfaces:**
- Produces: `mortgageProperty(state: GameState, playerId: string, tileID: number): void`
- Produces: `unmortgageProperty(state: GameState, playerId: string, tileID: number): void`

- [ ] **Step 1: Write failing tests for mortgage & redemption in `apps/server/src/economy.test.ts`**
  - Test mortgage gives 50% of price for `normal`, `bookmaker`, `car`, and `gamedev`.
  - Test mortgage blocked if property has buildings OR if any property in the same group has buildings.
  - Test mortgage blocked if already mortgaged or non-owner.
  - Test redemption costs exact 55% integer amount (`Math.ceil((price * 55) / 100)`).
  - Test redemption blocked if player cannot afford or if not mortgaged.
- [ ] **Step 2: Run test to verify it fails**
- [ ] **Step 3: Implement exact group check and 55% redemption in `apps/server/src/game/property.ts`**
- [ ] **Step 4: Run test to verify it passes**

---

### Task 5: Client UI Synchronization & Visual Representation

**Files:**
- Modify: `apps/client/src/components/BackOfCard.tsx`
- Modify: `apps/client/src/components/Tile.tsx`

- [ ] **Step 1: Update `BackOfCard.tsx`**
  - Display owner name when owned: `Владелец: {state.players[ownership]?.name}`.
  - Display current building level: `🏠 X филиала` / `🏢 Штаб-квартира`.
  - Update unmortgage cost calculation to `Math.ceil(((tile?.price ?? 0) * 55) / 100)`.
  - Prevent mortgaging when any property in the group has branches (`groupHasHouses`).
  - Update action button labels and titles ("Построить филиал" / "Штаб-квартира", "Продать филиал (+100% возврат $...)").
- [ ] **Step 2: Update `Tile.tsx`**
  - Ensure title and building indicators correctly show owner name, mortgage badge, branches and HQ.
- [ ] **Step 3: Run `pnpm -r typecheck` and `pnpm build` to verify clean frontend compilation**

---

### Task 6: Comprehensive Verification & Visual Testing

- [ ] **Step 1: Run full test suite (`pnpm -r test`)**
- [ ] **Step 2: Run typecheck (`pnpm -r typecheck`)**
- [ ] **Step 3: Run linter (`pnpm lint`)**
- [ ] **Step 4: Launch server and run Playwright verification with 2 players**
  - Create room, connect Player 1 and Player 2.
  - Buy properties across industries.
  - Build monopoly, construct branches and headquarters.
  - Test mortgage, verify zero rent, test redemption.
  - Capture screenshots and save to artifacts directory.
- [ ] **Step 5: Prepare comprehensive Stage 2 report in artifacts**
