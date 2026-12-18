import { Module, Global } from '@nestjs/common'
import { ProjectController } from './project.controller'
import { ProjectService } from './project.services'
import { ConnectionUtils } from './connection.utils'
import { WidgetManager } from '@main/modules/widgets/widget.manager'
import { BrowserGateway } from './browser.gateway'
import { Rest } from '../client/rest/base.rest'
import { DesignLockService } from './design-lock.service';
import { CONNECTION_UTILS, PROJECT_SERVICE } from "@main/constants";

@Global()
@Module({
  controllers: [ ProjectController ],
  providers: [
    ProjectService,
    ConnectionUtils,
    WidgetManager,
    BrowserGateway,
    Rest,
    DesignLockService,
    { provide: PROJECT_SERVICE, useExisting: ProjectService },
    { provide: CONNECTION_UTILS, useExisting: ConnectionUtils },
  ],
  exports: [ ProjectService, ConnectionUtils, BrowserGateway, WidgetManager, DesignLockService, PROJECT_SERVICE, CONNECTION_UTILS ]
})
export class ProjectModule {
}
