import { Injectable, Logger } from '@nestjs/common';
import { NotificationType, Permission } from '@bookorbit/types';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { LibraryService } from '../library/library.service';
import { NotificationService } from '../notification/notification.service';
import { ContentFilterRepository } from '../user/content-filter.repository';
import { BookRequestRepository } from './book-request.repository';

export interface RequestNotification {
  title: string;
  message: string;
  actionUrl?: string;
  meta?: Record<string, unknown>;
}

/**
 * One place for the two audiences this feature notifies, so the grab pipeline and the approval
 * flow cannot drift on who hears about what. A failed notification never fails the operation that
 * triggered it: a book that landed has landed whether or not the mail went out.
 */
@Injectable()
export class BookRequestNotifier {
  private readonly logger = new Logger(BookRequestNotifier.name);

  constructor(
    private readonly notifications: NotificationService,
    private readonly repo: BookRequestRepository,
    private readonly libraries: LibraryService,
    private readonly contentFilters: ContentFilterRepository,
  ) {}

  /** Everyone who can act on the queue, resolved by permission rather than by enumerating users. */
  async notifyApprovers(type: NotificationType, payload: RequestNotification): Promise<void> {
    await this.dispatch(type, { ...payload, scope: { kind: 'permission', permission: Permission.ManageBookRequests } });
  }

  /**
   * Who hears about one request going wrong.
   *
   * A self-serve row is nobody's queue item. Its owner picked the release, is the only person who
   * can act on what happened to it, and was deliberately kept out of the moderation queue on the
   * way in; telling every approver about it would be noise about work that is not theirs.
   */
  async notifyResponsible(request: { id: number; selfServe: boolean }, type: NotificationType, payload: RequestNotification): Promise<void> {
    if (request.selfServe) return this.notifyInterested(request.id, type, payload);
    return this.notifyApprovers(type, payload);
  }

  /** The requester plus every subscriber: everyone who put their name against this book. */
  async notifyInterested(requestId: number, type: NotificationType, payload: RequestNotification): Promise<void> {
    const userIds = await this.findInterestedUserIds(requestId, type);
    for (const userId of userIds) {
      await this.dispatch(type, { ...payload, scope: { kind: 'user', userId } });
    }
  }

  /**
   * The same audience, told that their book landed, with the link resolved for each of them.
   *
   * Where a request files is deliberately allowed to be a library the requester cannot read: the
   * operator chose the instance default for the whole instance, and somebody who cannot see it is
   * exactly who it exists for. Saying so with a link that answers 403 is not deliberate. Anybody
   * who can open the book is sent to the book; everybody else is sent to their request list,
   * which is theirs whatever the destination turned out to be.
   *
   * Library access is only the first gate. Content restrictions hide individual books inside a
   * library somebody can otherwise open, so a restricted reader was still being handed a link to
   * a book their own queries refuse to return. Somebody exempted from their restrictions for
   * their own requests can open this one by definition, since this is one. The remaining case,
   * a restricted reader whose rules happen to admit this book anyway, is sent to the request list
   * rather than resolved exactly: one extra click beats a link that answers nothing.
   */
  async notifyBookAvailable(requestId: number, bookId: number | null, payload: Omit<RequestNotification, 'actionUrl'>): Promise<void> {
    const userIds = await this.findInterestedUserIds(requestId, NotificationType.BookRequestAvailable);
    if (userIds.length === 0) return;
    const reachers = bookId === null ? new Set<number>() : await this.findBookReachers(requestId, bookId, userIds);

    for (const userId of userIds) {
      const actionUrl = bookId !== null && reachers.has(userId) ? `/book/${bookId}` : '/requests';
      await this.dispatch(NotificationType.BookRequestAvailable, { ...payload, actionUrl, scope: { kind: 'user', userId } });
    }
  }

  private async findInterestedUserIds(requestId: number, type: NotificationType): Promise<number[]> {
    const started = Date.now();
    try {
      return await this.repo.findInterestedUserIds(requestId);
    } catch (error) {
      this.logger.warn(
        `[book_request.notify] [fail] requestId=${requestId} type=${type} durationMs=${Date.now() - started} errorClass=${error instanceof Error ? error.name : 'Unknown'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - notification recipients could not be resolved`,
      );
      return [];
    }
  }

  private async findBookReachers(requestId: number, bookId: number, userIds: number[]): Promise<Set<number>> {
    const started = Date.now();
    try {
      const libraryId = await this.repo.findBookLibraryId(bookId);
      if (libraryId === null) return new Set<number>();
      const reachers = await this.libraries.findUserIdsWithAccess(libraryId, userIds);
      if (reachers.size === 0) return reachers;
      const restricted = await this.contentFilters.hasAnyContentFilters([...reachers]);
      const exempt = restricted.size > 0 ? await this.contentFilters.findExemptUserIds([...restricted]) : new Set<number>();
      return new Set([...reachers].filter((userId) => !restricted.has(userId) || exempt.has(userId)));
    } catch (error) {
      this.logger.warn(
        `[book_request.notify] [fail] requestId=${requestId} bookId=${bookId} durationMs=${Date.now() - started} errorClass=${error instanceof Error ? error.name : 'Unknown'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - book access could not be resolved; using requests link`,
      );
      return new Set<number>();
    }
  }

  private async dispatch(
    type: NotificationType,
    payload: RequestNotification & { scope: Parameters<NotificationService['notify']>[0]['scope'] },
  ): Promise<void> {
    const started = Date.now();
    try {
      await this.notifications.notify({ type, ...payload });
    } catch (error) {
      this.logger.warn(
        `[book_request.notify] [fail] type=${type} durationMs=${Date.now() - started} errorClass=${error instanceof Error ? error.name : 'Unknown'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - notification dispatch failed`,
      );
    }
  }
}
