export type Fetch = typeof globalThis.fetch;
export type Credential = {
  username?: string;
  password?: string;
  fingerPrint?: string;
  fingerGenPrint?: string;
  fingerGenPrint3?: string;
};
export type CredentialProvider = () => Credential | Promise<Credential>;
export type HelperConfig = {
  provider?: CredentialProvider;
  cookieJar?: CookieJar;
  generatePreviewUrlForFirstPage?: boolean;
  /**
   * Invoked when id.tsinghua.edu.cn responds with the double-authentication
   * (二次认证) page. Receives the internal cookie-carrying fetch; must complete
   * the 2FA dance and return the HTML at the final redirect URL (which contains
   * the ticket anchor). If not provided, DOUBLE_AUTH is thrown as before.
   */
  twoFactorHandler?: (fetch: Fetch) => Promise<string>;
};
export declare enum FailReason {
  NO_CREDENTIAL = "no credential provided",
  ERROR_FETCH_FROM_ID = "could not fetch ticket from id.tsinghua.edu.cn",
  DOUBLE_AUTH = "double authentication required",
  BAD_CREDENTIAL = "bad credential",
  CAPTCHA_REQUIRED = "captcha required",
  ERROR_ROAMING = "could not roam to learn.tsinghua.edu.cn",
  NOT_LOGGED_IN = "not logged in or login timeout",
  NOT_IMPLEMENTED = "not implemented",
  INVALID_RESPONSE = "invalid response",
  UNEXPECTED_STATUS = "unexpected status",
  OPERATION_FAILED = "operation failed"
}
export declare class ApiError extends Error {
  reason: FailReason;
  extra?: unknown | undefined;
  constructor(reason: FailReason, extra?: unknown | undefined);
}
export declare enum SemesterType {
  FALL = "fall",
  SPRING = "spring",
  SUMMER = "summer",
  UNKNOWN = ""
}
export declare enum ContentType {
  NOTIFICATION = "notification",
  FILE = "file",
  HOMEWORK = "homework",
  DISCUSSION = "discussion",
  QUESTION = "question",
  QUESTIONNAIRE = "questionnaire"
}
interface IUserInfo {
  name: string;
  department: string;
}
export type UserInfo = IUserInfo;
interface ISemesterInfo {
  id: string;
  startDate: Date;
  endDate: Date;
  startYear: number;
  endYear: number;
  type: SemesterType;
}
export type SemesterInfo = ISemesterInfo;
export declare enum CourseType {
  STUDENT = "student",
  TEACHER = "teacher"
}
interface ICourseInfo {
  id: string;
  name: string;
  chineseName: string;
  englishName: string;
  timeAndLocation: string[];
  url: string;
  teacherName: string;
  teacherNumber: string;
  courseNumber: string;
  courseIndex: number;
  courseType: CourseType;
}
export type CourseInfo = ICourseInfo;
interface IRemoteFile {
  id: string;
  name: string;
  downloadUrl: string;
  previewUrl: string;
  size: string;
}
export type RemoteFile = IRemoteFile;
export interface INotification {
  id: string;
  title: string;
  content: string;
  hasRead: boolean;
  url: string;
  markedImportant: boolean;
  publishTime: Date;
  publisher: string;
  expireTime?: Date;
  isFavorite: boolean;
  comment?: string;
}
export interface INotificationDetail {
  attachment?: RemoteFile;
}
export type Notification = INotification & INotificationDetail;
interface IFileCategory {
  id: string;
  title: string;
  creationTime: Date;
}
export type FileCategory = IFileCategory;
interface IFile {
  /** previously `id2` */
  id: string;
  /** previously `id` */
  fileId: string;
  /** note: will be unset when calling `getFileListByCategory` */
  category?: FileCategory;
  /** size in byte */
  rawSize: number;
  /** inaccurate size description (like '1M') */
  size: string;
  title: string;
  description: string;
  uploadTime: Date;
  publishTime: Date;
  downloadUrl: string;
  /** preview is not supported on all types of files, check before use */
  previewUrl: string;
  isNew: boolean;
  markedImportant: boolean;
  visitCount: number;
  downloadCount: number;
  fileType: string;
  /** for compatibility */
  remoteFile: RemoteFile;
  /** could not get favorite or comment info when using `getFileList` or in TA mode */
  isFavorite?: boolean;
  comment?: string;
}
export type File = IFile;
export interface IHomeworkStatus {
  submitted: boolean;
  graded: boolean;
}
export declare enum HomeworkGradeLevel {
  /** 已阅 */
  CHECKED = "checked",
  A_PLUS = "A+",
  A = "A",
  A_MINUS = "A-",
  B_PLUS = "B+",
  /** 优秀 */
  DISTINCTION = "distinction",
  B = "B",
  B_MINUS = "B-",
  C_PLUS = "C+",
  C = "C",
  C_MINUS = "C-",
  G = "G",
  D_PLUS = "D+",
  D = "D",
  /** 免课 */
  EXEMPTED_COURSE = "exempted course",
  P = "P",
  EX = "EX",
  /** 免修 */
  EXEMPTION = "exemption",
  /** 通过 */
  PASS = "pass",
  /** 不通过 */
  FAILURE = "failure",
  W = "W",
  I = "I",
  /** 缓考 */
  INCOMPLETE = "incomplete",
  NA = "NA",
  F = "F"
}
export interface IHomework extends IHomeworkStatus {
  id: string;
  /** @deprecated use `id` */
  studentHomeworkId: string;
  baseId: string;
  title: string;
  deadline: Date;
  lateSubmissionDeadline?: Date;
  url: string;
  completionType: HomeworkCompletionType;
  submissionType: HomeworkSubmissionType;
  submitUrl: string;
  submitTime?: Date;
  isLateSubmission: boolean;
  grade?: number;
  /** some homework has levels but not grades, like A/B/.../F */
  gradeLevel?: HomeworkGradeLevel;
  gradeTime?: Date;
  graderName?: string;
  gradeContent?: string;
  isFavorite: boolean;
  favoriteTime?: Date;
  comment?: string;
  excellentHomeworkList?: ExcellentHomework[];
}
export interface IHomeworkDetail {
  description?: string;
  /** attachment from teacher */
  attachment?: RemoteFile;
  /** answer from teacher */
  answerContent?: string;
  answerAttachment?: RemoteFile;
  /** submitted content from student */
  submittedContent?: string;
  submittedAttachment?: RemoteFile;
  /** grade from teacher */
  gradeAttachment?: RemoteFile;
}
export type Homework = IHomework & IHomeworkDetail;
export declare enum HomeworkCompletionType {
  INDIVIDUAL = 1,
  GROUP = 2
}
export declare enum HomeworkSubmissionType {
  WEB_LEARNING = 2,
  OFFLINE = 0
}
export interface IExcellentHomework {
  id: string;
  baseId: string;
  title: string;
  url: string;
  completionType: HomeworkCompletionType;
  author: {
    id: string;
    name: string;
    anonymous: boolean;
  };
}
export type ExcellentHomework = IExcellentHomework & IHomeworkDetail;
export interface IHomeworkTA {
  id: string;
  index: number;
  title: string;
  description: string;
  publisherId: string;
  publishTime: Date;
  startTime: Date;
  deadline: Date;
  lateSubmissionDeadline?: Date;
  url: string;
  completionType: HomeworkCompletionType;
  submissionType: HomeworkSubmissionType;
  gradedCount: number;
  submittedCount: number;
  unsubmittedCount: number;
}
export type HomeworkTA = IHomeworkTA;
export interface IHomeworkSubmitAttachment {
  filename: string;
  content: Blob;
}
export interface IDiscussionBase {
  id: string;
  title: string;
  publisherName: string;
  publishTime: Date;
  lastReplierName: string;
  lastReplyTime: Date;
  visitCount: number;
  replyCount: number;
  isFavorite: boolean;
  comment?: string;
}
interface IDiscussion extends IDiscussionBase {
  url: string;
  boardId: string;
}
export type Discussion = IDiscussion;
interface IQuestion extends IDiscussionBase {
  url: string;
  question: string;
}
export type Question = IQuestion;
interface IDiscussionBoard {
  boardId: string;
  title: string;
}
export type DiscussionBoard = IDiscussionBoard;
export declare enum QuestionnaireDetailType {
  SINGLE = "dnx",
  MULTI = "dox",
  TEXT = "wd"
}
export interface QuestionnaireDetail {
  id: string;
  index: number;
  type: QuestionnaireDetailType;
  required: boolean;
  title: string;
  score?: number;
  options?: {
    id: string;
    index: number;
    title: string;
  }[];
}
export declare enum QuestionnaireType {
  VOTE = "tp",
  FORM = "tb",
  SURVEY = "wj"
}
export interface IQuestionnaire {
  id: string;
  type: QuestionnaireType;
  title: string;
  startTime: Date;
  endTime: Date;
  uploadTime: Date;
  uploaderId: string;
  uploaderName: string;
  submitTime?: Date;
  isFavorite: boolean;
  comment?: string;
  url: string;
  detail: QuestionnaireDetail[];
}
export type Questionnaire = IQuestionnaire;
interface IStudent {
  student_id: string;
  real_name: string;
  gender: string;
  class_name: string;
  student_type: string;
  department: string;
  phone_number: string;
  email: string;
  nationality: string;
}
export type Student = IStudent;
export type ContentTypeMap = {
  [ContentType.NOTIFICATION]: Notification;
  [ContentType.FILE]: File;
  [ContentType.HOMEWORK]: Homework;
  [ContentType.DISCUSSION]: Discussion;
  [ContentType.QUESTION]: Question;
  [ContentType.QUESTIONNAIRE]: Questionnaire;
};
interface ICourseContent<T extends ContentType> {
  [id: string]: ContentTypeMap[T][];
}
export type CourseContent<T extends ContentType = ContentType> = ICourseContent<T>;
interface IFavoriteItem {
  id: string;
  type: ContentType;
  title: string;
  time: Date;
  state: string;
  /** extra message. For homework, this will be deadline (plus score if graded). It's too flexible and hard to parse so we leave it as is. */
  extra?: string;
  semesterId: string;
  courseId: string;
  pinned: boolean;
  pinnedTime?: Date;
  comment?: string;
  addedTime: Date;
  /** for reference */
  itemId: string;
}
export type FavoriteItem = IFavoriteItem;
interface ICommentItem {
  id: string;
  type: ContentType;
  content: string;
  contentHTML: string;
  title: string;
  semesterId: string;
  courseId: string;
  commentTime: Date;
  /** for reference */
  itemId: string;
}
export type CommentItem = ICommentItem;
export interface CalendarEvent {
  location: string;
  status: string;
  startTime: string;
  endTime: string;
  date: string;
  courseName: string;
}
export declare enum Language {
  ZH = "zh",
  EN = "en"
}
type CookieJar = {
  [domain: string]: {
    [key: string]: string;
  };
};
export declare const ID_PREFIX = "https://id.tsinghua.edu.cn";
export declare const LEARN_PREFIX = "https://learn.tsinghua.edu.cn";
export declare const REGISTRAR_PREFIX = "https://zhjw.cic.tsinghua.edu.cn";
export declare const ID_LOGIN = "https://id.tsinghua.edu.cn/do/off/ui/auth/login/form/bb5df85216504820be7bba2b0ae1535b/0";
export declare const ID_LOGOUT = "https://id.tsinghua.edu.cn/logout";
export declare const ID_LOGIN_CHECK = "https://id.tsinghua.edu.cn/do/off/ui/auth/login/check";
export declare const ID_LOGIN_CHECK_SINGLE = "https://id.tsinghua.edu.cn/do/off/ui/auth/login/checkSingle";
export declare const LEARN_AUTH_ROAM: (ticket: string) => string;
export declare const LEARN_LOGOUT = "https://learn.tsinghua.edu.cn/f/j_spring_security_logout";
export declare const LEARN_HOMEPAGE: (courseType: CourseType) => "https://learn.tsinghua.edu.cn/f/wlxt/index/course/student/" | "https://learn.tsinghua.edu.cn/f/wlxt/index/course/teacher/";
export declare const LEARN_STUDENT_COURSE_LIST_PAGE = "https://learn.tsinghua.edu.cn/f/wlxt/index/course/student/";
export declare const LEARN_SEMESTER_LIST: (courseType: CourseType) => "https://learn.tsinghua.edu.cn/b/kc/v_wlkc_jsb_jbxxb/queryxnxq" | "https://learn.tsinghua.edu.cn/b/wlxt/kc/v_wlkc_xs_xktjb_coassb/queryxnxq";
export declare const LEARN_CURRENT_SEMESTER = "https://learn.tsinghua.edu.cn/b/kc/zhjw_v_code_xnxq/getCurrentAndNextSemester";
export declare const LEARN_COURSE_LIST: (semester: string, courseType: CourseType, lang: Language, coCourseIndex: number) => string;
export declare const LEARN_COURSE_PAGE: (courseID: string, courseType: CourseType) => string;
export declare const LEARN_COURSE_TIME_LOCATION: (courseID: string) => string;
export declare const LEARN_FILE_LIST: (courseID: string, courseType: CourseType) => string;
export declare const LEARN_FILE_CATEGORY_LIST: (courseID: string, courseType: CourseType) => string;
export declare const LEARN_FILE_LIST_BY_CATEGORY_STUDENT: (courseID: string, categoryId: string) => string;
export declare const LEARN_FILE_LIST_BY_CATEGORY_TEACHER = "https://learn.tsinghua.edu.cn/b/wlxt/kj/v_kjxxb_wjwjb/teacher/pageList";
export declare const LEARN_FILE_LIST_BY_CATEGORY_TEACHER_FORM_DATA: (courseID: string, categoryId: string) => FormData;
export declare const LEARN_FILE_DOWNLOAD: (fileID: string, courseType: CourseType) => string;
export declare const LEARN_FILE_PREVIEW: (type: ContentType, fileID: string, courseType: CourseType, firstPageOnly?: boolean) => string;
export declare const LEARN_NOTIFICATION_LIST: (courseType: CourseType, expired: boolean) => string;
export declare const LEARN_NOTIFICATION_DETAIL: (courseID: string, notificationID: string, courseType: CourseType) => string;
export declare const LEARN_NOTIFICATION_EDIT: (courseType: CourseType) => string;
export declare const LEARN_HOMEWORK_LIST_NEW = "https://learn.tsinghua.edu.cn/b/wlxt/kczy/zy/student/zyListWj";
export declare const LEARN_HOMEWORK_LIST_SUBMITTED = "https://learn.tsinghua.edu.cn/b/wlxt/kczy/zy/student/zyListYjwg";
export declare const LEARN_HOMEWORK_LIST_GRADED = "https://learn.tsinghua.edu.cn/b/wlxt/kczy/zy/student/zyListYpg";
export declare const LEARN_HOMEWORK_LIST_EXCELLENT = "https://learn.tsinghua.edu.cn/b/wlxt/kczy/zy/student/yxzylist";
export declare const LEARN_HOMEWORK_LIST_SOURCE: {
  url: string;
  status: {
    submitted: boolean;
    graded: boolean;
  };
}[];
export declare const LEARN_HOMEWORK_PAGE: (courseID: string, id: string) => string;
export declare const LEARN_HOMEWORK_EXCELLENT_PAGE: (courseID: string, id: string) => string;
export declare const LEARN_HOMEWORK_DETAIL = "https://learn.tsinghua.edu.cn/b/wlxt/kczy/zy/student/detail";
export declare const LEARN_HOMEWORK_DETAIL_FORM_DATA: (baseId: string) => FormData;
export declare const LEARN_HOMEWORK_DOWNLOAD: (courseID: string, attachmentID: string) => string;
export declare const LEARN_HOMEWORK_SUBMIT_PAGE: (courseID: string, id: string) => string;
export declare const LEARN_HOMEWORK_SUBMIT = "https://learn.tsinghua.edu.cn/b/wlxt/kczy/zy/student/tjzy";
export declare const LEARN_HOMEWORK_SUBMIT_FORM_DATA: (id: string, content?: string, attachment?: IHomeworkSubmitAttachment, removeAttachment?: boolean) => FormData;
export declare const LEARN_HOMEWORK_LIST_TEACHER = "https://learn.tsinghua.edu.cn/b/wlxt/kczy/zy/teacher/pageList";
export declare const LEARN_HOMEWORK_DETAIL_TEACHER: (courseID: string, homeworkID: string) => string;
export declare const LEARN_DISCUSSION_LIST: (courseID: string, courseType: CourseType) => string;
export declare const LEARN_DISCUSSION_BOARD_LIST: (courseID: string, courseType: CourseType) => string;
export declare const LEARN_DISCUSSION_BOARD_LIST_FORM_DATA: (courseID: string) => FormData;
export declare const LEARN_DISCUSSION_DETAIL: (courseID: string, boardID: string, discussionID: string, courseType: CourseType, tabId?: number) => string;
export declare const LEARN_QUESTION_LIST_ANSWERED: (courseID: string, courseType: CourseType) => string;
export declare const LEARN_QUESTION_DETAIL: (courseID: string, questionID: string, courseType: CourseType) => string;
export declare const LEARN_QNR_LIST_ONGOING = "https://learn.tsinghua.edu.cn/b/wlxt/kcwj/wlkc_wjb/student/pageListWks";
export declare const LEARN_QNR_LIST_ENDED = "https://learn.tsinghua.edu.cn/b/wlxt/kcwj/wlkc_wjb/student/pageListYjs";
/** Note: This page is accessible even with an invalid `qnrID` as long as you have access to the given `courseID`. */
export declare const LEARN_QNR_SUBMIT_PAGE: (courseID: string, qnrID: string, type: QuestionnaireType) => string;
export declare const LEARN_QNR_DETAIL = "https://learn.tsinghua.edu.cn/b/wlxt/kcwj/wlkc_wjb/student/getWjnr";
export declare const LEARN_QNR_DETAIL_FORM: (courseID: string, qnrID: string) => FormData;
export declare const LEARN_STUDENT_LIST = "https://learn.tsinghua.edu.cn/b/wlxt/qz/v_wlkc_qzcyb/xsxx/teacher/pageXsList";
export declare const LEARN_STUDENT_LIST_FORM_DATA: (courseID: string) => FormData;
export declare const WebsiteShowLanguage: {
  zh: string;
  en: string;
};
export declare const LEARN_WEBSITE_LANGUAGE: (lang: Language) => string;
export declare const LEARN_FAVORITE_ADD: (type: ContentType, id: string) => string;
export declare const LEARN_FAVORITE_REMOVE: (id: string) => string;
export declare const LEARN_FAVORITE_LIST: (type?: ContentType) => string;
export declare const LEARN_FAVORITE_PIN = "https://learn.tsinghua.edu.cn/b/xt/wlkc_xsscb/student/addZd";
export declare const LEARN_FAVORITE_UNPIN = "https://learn.tsinghua.edu.cn/b/xt/wlkc_xsscb/student/delZd";
export declare const LEARN_FAVORITE_PIN_UNPIN_FORM_DATA: (id: string) => FormData;
export declare const LEARN_COMMENT_SET = "https://learn.tsinghua.edu.cn/b/wlxt/xt/wlkc_xsbjb/add";
export declare const LEARN_COMMENT_SET_FORM_DATA: (type: ContentType, id: string, content: string) => FormData;
export declare const LEARN_COMMENT_LIST: (type?: ContentType) => string;
export declare const LEARN_PAGE_LIST_FORM_DATA: (courseID?: string) => FormData;
export declare const LEARN_SORT_COURSES = "https://learn.tsinghua.edu.cn/b/wlxt/kc/wlkc_kcpxb/addorUpdate";
export declare const REGISTRAR_TICKET_FORM_DATA: () => FormData;
export declare const REGISTRAR_TICKET = "https://learn.tsinghua.edu.cn/b/wlxt/common/auth/gnt";
export declare const REGISTRAR_AUTH: (ticket: string) => string;
export declare const REGISTRAR_CALENDAR: (startDate: string, endDate: string, graduate?: boolean, callbackName?: string) => string;
/** add CSRF token to any request URL as parameters */
export declare const addCSRFTokenToUrl: (url: string, token: string) => string;
/** the main helper class */
export declare class Learn2018Helper {
  #private;
  previewFirstPage: boolean;
  /** you can provide a CookieJar and / or CredentialProvider in the configuration */
  constructor(config?: HelperConfig);
  /** get a reference to the internal cookie jar (for persistence) */
  getCookieJar(): CookieJar;
  /** get the internal cookie-carrying fetch (for out-of-band auth flows sharing this session) */
  getFetch(): Fetch;
  /** fetch CSRF token from helper (invalid after login / re-login), might be '' if not logged in */
  getCSRFToken(): string;
  /** fetch any url using CSRF token and cookie from helper */
  fetchWithToken(input: string | URL | Request, init?: RequestInit): Promise<Response>;
  /** manually set CSRF token (useful when you want to reuse previous token) */
  setCSRFToken(csrfToken: string): void;
  private fetchCSRFToken;
  /** login is necessary if you do not provide a `CredentialProvider` */
  login(username?: string, password?: string, fingerPrint?: string, fingerGenPrint?: string, fingerGenPrint3?: string): Promise<void>;
  /**
   * （本地补丁 #6）Passkey 无密码登录：外部已通过 /api/webauthn/login/verify
   * 完成验证后调用。i_pass 提交的是 SM2(用户名)（学校侧约定，见登录页 webAuthnLogin.js）。
   */
  loginWithPasskey(username: string, fingerPrint: string, fingerGenPrint?: string, fingerGenPrint3?: string): Promise<void>;
  /**
   * （本地补丁 #7）用内部 cookie 会话请求任意 URL。
   * 供实名认证二维码、WebAuthn 等外部登录流程共享同一会话。
   */
  fetchWithSession(url: string | URL | Request, init?: RequestInit): Promise<Response>;
  /**
   * （本地补丁 #6）实名认证扫码：外部轮询拿到回调 URL 后调用。
   * 先尝试 CSRF 探活（回调可能已直接漫游进 learn），否则按登录响应锚点收尾。
   */
  resumeLoginFromUrl(url: string): Promise<void>;
  /** logout (to make everyone happy) */
  logout(all?: boolean): Promise<void>;
  /** get user's name and department */
  getUserInfo(courseType?: CourseType): Promise<UserInfo>;
  /**
   * Get calendar items during the specified period (in yyyymmdd format).
   * @param startDate start date (inclusive)
   * @param endDate end date (inclusive)
   * If the API returns any error, this function will throw `FailReason.INVALID_RESPONSE`,
   * and we currently observe a limit of no more that 29 days.
   * Otherwise it will return the parsed data (might be empty if the period is too far away from now)
   */
  getCalendar(startDate: string, endDate: string, graduate?: boolean): Promise<CalendarEvent[]>;
  getSemesterIdList(courseType?: CourseType): Promise<string[]>;
  getCurrentSemester(): Promise<SemesterInfo>;
  /** get all courses in the specified semester */
  getCourseList(semesterID: string, courseType?: CourseType): Promise<CourseInfo[]>;
  /**
   * Get certain type of content of all specified courses.
   * It actually wraps around other `getXXX` functions. You can ignore the failure caused by certain courses.
   */
  getAllContents<T extends ContentType>(courseIDs: string[], type: T, courseType?: CourseType, allowFailure?: boolean): Promise<CourseContent<T>>;
  /** Get all notifications （课程公告） of the specified course. */
  getNotificationList(courseID: string, courseType?: CourseType): Promise<Notification[]>;
  private getNotificationListKind;
  /** Get all files （课程文件） of the specified course. */
  getFileList(courseID: string, courseType?: CourseType): Promise<File[]>;
  /** Get file categories of the specified course. */
  getFileCategoryList(courseID: string, courseType?: CourseType): Promise<FileCategory[]>;
  /**
   * Get all files of the specified category of the specified course.
   * Note: this cannot get correct `visitCount` and `downloadCount` for student
   */
  getFileListByCategory(courseID: string, categoryId: string, courseType?: CourseType): Promise<File[]>;
  /** Get all homeworks （课程作业） of the specified course. */
  getHomeworkList(courseID: string): Promise<Homework[]>;
  getHomeworkList(courseID: string, courseType: CourseType.STUDENT): Promise<Homework[]>;
  getHomeworkList(courseID: string, courseType: CourseType.TEACHER): Promise<HomeworkTA[]>;
  /** Get all discussions （课程讨论） of the specified course. */
  getDiscussionList(courseID: string, courseType?: CourseType): Promise<Discussion[]>;
  /** Get all discussion boards（课程讨论区）of the specified course. */
  getDiscussionBoardList(courseID: string, courseType?: CourseType): Promise<DiscussionBoard[]>;
  /**
   * Get all notifications （课程答疑） of the specified course.
   * The student version supports only answered questions, while the teacher version supports all questions.
   */
  getAnsweredQuestionList(courseID: string, courseType?: CourseType): Promise<Question[]>;
  /**
   * Get all questionnaires （课程问卷/QNR） of the specified course.
   */
  getQuestionnaireList(courseID: string): Promise<Questionnaire[]>;
  private getQuestionnaireListAtUrl;
  private getQuestionnaireDetail;
  /**
   * Get all students（学生信息） of the specified course.
   */
  getStudentList(courseID: string): Promise<Student[]>;
  /**
   * Add an item to favorites. (收藏)
   */
  addToFavorites(type: ContentType, id: string): Promise<void>;
  /**
   * Remove an item from favorites. (取消收藏)
   */
  removeFromFavorites(id: string): Promise<void>;
  /**
   * Get favorites. (我的收藏)
   * If `courseID` or `type` is specified, only return favorites of that course or type.
   */
  getFavorites(courseID?: string, type?: ContentType): Promise<FavoriteItem[]>;
  /**
   * Pin a favorite item. (置顶)
   */
  pinFavoriteItem(id: string): Promise<void>;
  /**
   * Unpin a favorite item. (取消置顶)
   */
  unpinFavoriteItem(id: string): Promise<void>;
  /**
   * Set a comment. (备注)
   * Set an empty string to remove the comment.
   */
  setComment(type: ContentType, id: string, content: string): Promise<void>;
  /**
   * Get comments. (我的备注)
   * If `courseID` or `type` is specified, only return favorites of that course or type.
   */
  getComments(courseID?: string, type?: ContentType): Promise<CommentItem[]>;
  sortCourses(courseIDs: string[]): Promise<void>;
  private getHomeworkListAtUrl;
  private getExcellentHomeworkListByHomework;
  private parseNotificationDetail;
  private parseHomeworkAtUrl;
  private getHomeworkDetail;
  private parseHomeworkFile;
  private parseDiscussionBase;
  submitHomework(id: string, content?: string, attachment?: IHomeworkSubmitAttachment, removeAttachment?: boolean): Promise<void>;
  setLanguage(lang: Language): Promise<void>;
  getCurrentLanguage(): Language;
}
export type { CookieJar };