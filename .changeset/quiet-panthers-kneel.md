---
'fast-map-cache': patch
---

收敛 benchmark 与文档口径，刷新开发依赖，并适配新版 `tsdown` 打包配置。

- 使用固定 seed 的访问模式和固定迭代次数，让 benchmark 更稳定、更可复现
- 为 TTL 缓存补充 `IFastTTLCache` 接口
- 移除 `FastCacheWithTTL` 中纯透传的冗余 override
- 将性能文档调整为只陈述可复核的测试结论
- 更新一批开发依赖，并将 `tsdown` 升级到 `0.21.x`
- 升级 `vitest` / `@vitest/coverage-v8` 与 `commitlint` 到已修复漏洞的版本
- 显式补充与 `Vitest 4` 兼容的 `vite` 开发依赖
- 通过 `pnpm.overrides` 锁定安全的 `ajv` 与 `read-yaml-file` 传递依赖版本
- 调整包导出字段与打包配置，通过 `publint` 校验
