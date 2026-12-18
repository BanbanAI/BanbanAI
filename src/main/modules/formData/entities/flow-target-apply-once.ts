import { TableUID } from "@common/types/project";
import { Entity, EntityRepository, Property, Unique } from "@mikro-orm/core";
import { unique } from "@common/utils/unique";
import { PrimaryKey } from "@main/decorators/primary-key";


@Entity({
  tableName: "flow_target_apply_once_records",
  customRepository: () => FlowTargetApplyOnceRepository,
})
@Unique({
  name: "flow_target_apply_once_unique",
  properties: ["sourceNocodeId", "sourceTableId", "sourceUuid", "nodeUid"],
})
export class FlowTargetApplyOnce {
  @PrimaryKey({ mongoLike: global.mongoLike })
  id: string = unique(32);

  @Property({ fieldName: "source_nocode_id", type: "string" })
  sourceNocodeId: string;

  @Property({ fieldName: "source_table_id", type: "string" })
  sourceTableId: TableUID;

  @Property({ fieldName: "source_uuid", type: "string" })
  sourceUuid: string;

  @Property({ fieldName: "node_uid", type: "string" })
  nodeUid: string;

  @Property({ fieldName: "todo_id", nullable: true, type: "string" })
  todoId?: string;

  @Property({ fieldName: "target_nocode_id", type: "string" })
  targetNocodeId: string;

  @Property({ fieldName: "target_table_id", type: "string" })
  targetTableId: TableUID;

  @Property({ fieldName: "target_uuids", nullable: true, type: "json" })
  targetUuids?: string[];

  @Property({ fieldName: "applied_at", type: "bigint" })
  appliedAt: number = Date.now();
}

export class FlowTargetApplyOnceRepository extends EntityRepository<FlowTargetApplyOnce> {}
