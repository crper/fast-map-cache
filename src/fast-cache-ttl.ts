import { FastCache } from './fast-cache.js'
import type { CacheKey, CacheNode, CacheOptions, CacheStats, IFastTTLCache } from './types.js'

/**
 * 带 TTL (Time To Live) 支持的高性能缓存实现。
 * 继承自 FastCache，并增加了一个按时间排序的独立链表，
 * 以实现 O(M) 复杂度的过期项目清理（M 为过期数量）。
 *
 * @important 在 Node.js 环境下使用 `autoCleanup: true` 时，
 * 内部定时器在支持的运行时会调用 `unref()`，因此通常不会单独阻止进程退出。
 * 如果缓存生命周期明确，仍建议调用 `destroy()` 主动清理定时器。
 */
export class FastCacheWithTTL<K extends CacheKey, V>
  extends FastCache<K, V>
  implements IFastTTLCache<K, V>
{
  private readonly ttl: number
  private cleanupTimer: ReturnType<typeof setInterval> | undefined

  // TTL 链表
  private readonly timeHead: CacheNode<K, V>
  private readonly timeTail: CacheNode<K, V>

  // 统计
  private expired = 0

  constructor(options: CacheOptions) {
    super(options.maxSize)

    if (options.ttl !== undefined && options.ttl <= 0) {
      throw new Error('TTL must be positive')
    }

    this.ttl = options.ttl ?? 0
    const autoCleanup = options.autoCleanup ?? false

    // 初始化 TTL 链表的哨兵节点
    this.timeHead = {} as CacheNode<K, V>
    this.timeTail = {} as CacheNode<K, V>
    this.timeHead.timeNext = this.timeTail
    this.timeTail.timePrev = this.timeHead

    if (autoCleanup && this.ttl > 0) {
      const cleanupInterval = options.cleanupInterval ?? this.ttl
      if (cleanupInterval <= 0) {
        throw new Error('cleanupInterval must be positive')
      }
      this.cleanupTimer = setInterval(() => this.cleanup(), cleanupInterval)
      // 在 Node.js 环境下，避免定时器阻塞进程退出
      const anyTimer = this.cleanupTimer as unknown as { unref?: () => void }
      if (typeof anyTimer.unref === 'function') {
        anyTimer.unref()
      }
    }
  }

  override get(key: K): V | undefined {
    const node = this.cache.get(key)

    if (node === undefined) {
      this.misses++
      return undefined
    }

    if (this.isExpired(node)) {
      this.delete(key) // Handles removal from both lists
      this.expired++
      this.misses++
      return undefined
    }

    // 调用父类 get 来处理 LRU 逻辑（移动到头部）和统计
    return super.get(key)
  }

  override set(key: K, value: V): void {
    const existingNode = this.cache.get(key)
    const now = this.ttl > 0 ? Date.now() : 0

    // 父类 set 会处理 LRU 链表和 cache map
    super.set(key, value)

    // 从 cache map 获取最新节点引用
    const node = this.cache.get(key)!
    node.timestamp = now

    if (existingNode) {
      this._moveToTimeListTail(node)
    } else {
      this._addToTimeListTail(node)
    }
  }

  override delete(key: K): boolean {
    const node = this.cache.get(key)
    if (node === undefined) {
      return false
    }

    // 从 TTL 链表移除
    this._removeFromTimeList(node)
    // 父类 delete 会处理 LRU 链表和 cache map
    return super.delete(key)
  }

  override clear(): void {
    super.clear() // 清理 LRU 链表和 cache map
    // 清理 TTL 链表
    this.timeHead.timeNext = this.timeTail
    this.timeTail.timePrev = this.timeHead
    this.expired = 0
  }

  override has(key: K): boolean {
    const node = this.cache.get(key)
    if (node === undefined) {
      return false
    }

    if (this.isExpired(node)) {
      this.delete(key) // Lazily remove expired item
      this.expired++
      return false
    }

    return true
  }

  override getStats(): CacheStats {
    const stats = super.getStats()
    return {
      ...stats,
      expired: this.expired,
    }
  }

  cleanup(): number {
    if (this.ttl === 0) {
      return 0
    }

    let removedCount = 0
    const now = Date.now()
    let currentNode = this.timeHead.timeNext

    while (currentNode && currentNode !== this.timeTail) {
      if (this.isExpired(currentNode, now)) {
        this.delete(currentNode.key) // 统一处理删除
        removedCount++
        this.expired++
        currentNode = this.timeHead.timeNext // 从头开始
      } else {
        // 因为 TTL 链表是按时间排序的，第一个未过期的出现，后续都无需再查
        break
      }
    }
    return removedCount
  }

  /**
   * 清理自动清理定时器，适合在可控生命周期中主动释放资源。
   */
  destroy(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer)
      this.cleanupTimer = undefined
    }
  }

  /**
   * 覆写统一删除入口：先维护 TTL 链表，再调用父类删除 LRU/Map。
   */
  protected override deleteNode(node: CacheNode<K, V>): void {
    this._removeFromTimeList(node)
    super.deleteNode(node)
  }

  private isExpired(node: CacheNode<K, V>, now?: number): boolean {
    if (this.ttl === 0 || node.timestamp === undefined) {
      return false
    }
    return (now ?? Date.now()) - node.timestamp > this.ttl
  }

  // --- TTL 链表内部操作 ---

  private _addToTimeListTail(node: CacheNode<K, V>): void {
    const prev = this.timeTail.timePrev!
    prev.timeNext = node
    node.timePrev = prev
    node.timeNext = this.timeTail
    this.timeTail.timePrev = node
  }

  private _removeFromTimeList(node: CacheNode<K, V>): void {
    if (node.timePrev) {
      node.timePrev.timeNext = node.timeNext ?? null
    }
    if (node.timeNext) {
      node.timeNext.timePrev = node.timePrev ?? null
    }
  }

  private _moveToTimeListTail(node: CacheNode<K, V>): void {
    this._removeFromTimeList(node)
    this._addToTimeListTail(node)
  }
}
