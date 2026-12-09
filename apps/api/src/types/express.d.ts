declare global {
  namespace Express {
    interface Request {
      ownerToken: string;
    }
  }
}

export {};
