import { persistCache } from '../../cache';
import { isPerpsTradeFilled } from '../../helpers/perps';
import { finishPerpsFeedback, startPerpsFeedback } from '../../helpers/perpsFeedback';
import { addActionHandler, setGlobal } from '../../index';
import {
  clearPerpsTrade,
  prunePerpsReceipts,
  updatePerpsAssets,
  updatePerpsBalanceDeposit,
  updatePerpsNavigation,
  updatePerpsOperation,
  updatePerpsTrade,
} from '../../reducers';
import { selectOpenSection } from '../../selectors';

addActionHandler('apiUpdate', (global, actions, update) => {
  switch (update.type) {
    case 'perpsOperationUpdated': {
      const { operation } = update;
      global = updatePerpsOperation(global, operation);
      // Storing an operation may drop old resolved ones from the journal, and their receipts go with them
      global = prunePerpsReceipts(global, operation.accountId);
      const { trade } = global.perps;

      // Once the operation is submitted, an order or a withdrawal leaves the modal for its toast or home card, and the
      // receipt of a leverage change replaces the progress, as on iOS. An operation that failed before the submission
      // goes back to the review, which the execution result decides.
      const isSubmitted = operation.stage !== 'preparing';
      const isProgressDone = trade?.step === 'progress' && trade.operationId === operation.id && isSubmitted;
      const quote = isProgressDone ? trade.quote : undefined;
      const isHandedOver = isProgressDone && quote?.kind !== 'leverage';
      const isDeposit = quote !== undefined && (quote.kind === 'open' || quote.kind === 'increase')
        && quote.funding !== 'balance';
      const isFollowedOnHome = isHandedOver && (isDeposit || trade.balanceWithdrawal !== undefined);
      if (isHandedOver) {
        global = clearPerpsTrade(global);
        if (isFollowedOnHome && selectOpenSection(global) === 'futures') {
          global = updatePerpsNavigation(global, { screen: 'home' });
        }
      } else if (isProgressDone) {
        global = updatePerpsTrade(global, { step: 'receipt' });
      }
      setGlobal(global);
      if (isHandedOver) startPerpsFeedback(operation, !isFollowedOnHome);
      if (isPerpsTradeFilled(operation)) finishPerpsFeedback(operation);
      persistCache();
      break;
    }

    case 'updatePerpsAssets': {
      global = updatePerpsAssets(global, update.assets, update.langCode, update.fetchedAt);
      setGlobal(global);

      const { market } = global.perps;
      // A catalogue in another language than the app is about to be replaced by the next refresh. A catalogue the
      // market is already built from needs no reload.
      const isOtherLanguage = update.langCode !== undefined && update.langCode !== global.settings.langCode;
      const isApplied = market !== undefined
        && market.langCode === update.langCode
        && market.assetsFetchedAt >= update.fetchedAt;
      if (!isOtherLanguage && !isApplied) {
        actions.loadPerpsMarket();
      }
      break;
    }

    case 'perpsDepositSubmitted':
      if (update.flow !== 'deposit') break;
      setGlobal(updatePerpsBalanceDeposit(global, update.accountId, {
        phase: 'submitted',
        depositTxHash: update.depositTxHash,
        at: Date.now(),
      }));
      break;

    case 'perpsExecuteComplete':
      if (update.flow !== 'deposit') break;
      setGlobal(updatePerpsBalanceDeposit(global, update.accountId, {
        phase: 'complete',
        depositTxHash: update.depositTxHash,
        status: update.result.status,
        at: Date.now(),
      }));
      break;

    case 'perpsExecuteFailed':
      if (update.flow !== 'deposit') break;
      setGlobal(updatePerpsBalanceDeposit(global, update.accountId, {
        phase: 'failed',
        depositTxHash: update.depositTxHash,
        error: update.error,
        at: Date.now(),
      }));
      break;

    case 'walletWithdraw':
      if (!update.error) break;
      actions.showDialog({ message: 'PerpsWithdrawalLeftOnBalance' });
      break;

    default:
      break;
  }
});
