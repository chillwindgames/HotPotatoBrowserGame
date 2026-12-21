import { MemoryStore } from "../../src/server/store.ts";
import { apiSuite } from "./api.shared.ts";

apiSuite("memory store", async () => new MemoryStore());
