import { Entity, Property, Unique } from "@mikro-orm/core";
import { PrimaryKey } from "@main/decorators/primary-key";
import { unique } from "@common/utils/unique";

export type AgentAppBindingObjectType = "form" | "field" | "view" | "page" | "flow";

@Entity({ tableName: "agent_app_binding" })
@Unique({ name: "agent_app_binding_object_unique", properties: ["appId", "objectType", "objectKey"] })
export class AgentAppBinding {
  @PrimaryKey({ mongoLike: global.mongoLike, length: 20 })
    id: string = unique(20);

  @Property()
    runId: string = "";

  @Property()
    appId: string = "";

  @Property()
    objectType: AgentAppBindingObjectType = "form";

  @Property()
    objectKey: string = "";

  @Property()
    objectId: string = "";

  @Property({ nullable: true })
    parentKey?: string = null;

  @Property({ columnType: "bigint" })
    createdAt: number = Date.now();
}
