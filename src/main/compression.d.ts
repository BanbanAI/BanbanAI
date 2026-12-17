declare module 'compression' {
  import { Request, RequestHandler, Response } from 'express';

  type CompressionFilter = (req: Request, res: Response) => boolean;

  type CompressionOptions = {
    threshold?: number | string,
    level?: number,
    memLevel?: number,
    strategy?: number,
    filter?: CompressionFilter,
  };

  function compression(options?: CompressionOptions): RequestHandler;

  namespace compression {
    function filter(req: Request, res: Response): boolean;
  }

  export = compression;
}
