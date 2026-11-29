import { Module } from '@nestjs/common';
import { SuppliesController } from './api/supplies.controller';
import { PeerStockStore } from './infrastructure/peer-stock.store';
import { SuppliesStore } from './infrastructure/supplies.store';

/** Domain "supplies": the household's emergency stock, kept by core (CORE_DATA_DIR/supplies.json). */
@Module({
  controllers: [SuppliesController],
  providers: [SuppliesStore, PeerStockStore],
  exports: [SuppliesStore, PeerStockStore],
})
export class SuppliesModule {}
