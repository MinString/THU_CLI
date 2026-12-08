import * as cheerio from "cheerio";
import { Base64 } from "js-base64";
import { sm2 } from "sm-crypto";
import { FormData as FormData$1 } from "node-fetch-native";
import { decodeHTML as decodeHTML$1 } from "entities";
// src/cookie.ts
const redirectStatus = /* @__PURE__ */ new Set([
	301,
	302,
	303,
	307,
	308
]);
function makeFetch(initialJar) {
	if (typeof window === "undefined") {
		const jar = initialJar ?? {};
		async function handleRedirect(init, resp) {
			if (!redirectStatus.has(resp.status)) return resp;
			const locationUrl = resp.headers.get("location");
			if (locationUrl === null) return resp;
			const requestUrl = resp.url;
			const redirectUrl = new URL(locationUrl, requestUrl).toString();
			const headers = new Headers(init.headers);
			headers.delete("host");
			const removeBody = resp.status === 303 || (resp.status === 301 || resp.status === 302) && init.method === "POST";
			if (removeBody) headers.delete("content-length");
			return await fetchCookie(redirectUrl, {
				...init,
				headers,
				...removeBody && {
					method: "GET",
					body: void 0
				}
			});
		}
		async function fetchCookie(input, init) {
			const url = input instanceof URL ? input : new URL(typeof input === "string" ? input : input.url);
			const cookie = Object.entries(jar[url.hostname] ?? {}).map(([k, v]) => `${k}=${v}`).join("; ");
			const headers = new Headers(init?.headers);
			headers.set("cookie", cookie);
			init = {
				...init,
				redirect: "manual",
				headers
			};
			const resp = await fetch(input, init);
			resp.headers.getSetCookie().forEach((cookie) => {
				const [nameValue] = cookie.split(";");
				const [name, value] = nameValue.split("=");
				jar[url.hostname] = jar[url.hostname] || {};
				jar[url.hostname][name] = value;
			});
			return await handleRedirect(init, resp);
		}
		return Object.assign(fetchCookie, { jar });
	} else return (input, init) => fetch(input, {
		...init,
		credentials: "include"
	});
}
// src/types.ts
let FailReason = /* @__PURE__ */ function(FailReason) {
	FailReason["NO_CREDENTIAL"] = "no credential provided";
	FailReason["ERROR_FETCH_FROM_ID"] = "could not fetch ticket from id.tsinghua.edu.cn";
	FailReason["DOUBLE_AUTH"] = "double authentication required";
	FailReason["BAD_CREDENTIAL"] = "bad credential";
	FailReason["CAPTCHA_REQUIRED"] = "captcha required";
	FailReason["ERROR_ROAMING"] = "could not roam to learn.tsinghua.edu.cn";
	FailReason["NOT_LOGGED_IN"] = "not logged in or login timeout";
	FailReason["NOT_IMPLEMENTED"] = "not implemented";
	FailReason["INVALID_RESPONSE"] = "invalid response";
	FailReason["UNEXPECTED_STATUS"] = "unexpected status";
	FailReason["OPERATION_FAILED"] = "operation failed";
	return FailReason;
}({});
var ApiError = class extends Error {
	constructor(reason, extra) {
		super(reason);
		this.reason = reason;
		this.extra = extra;
	}
};
let SemesterType = /* @__PURE__ */ function(SemesterType) {
	SemesterType["FALL"] = "fall";
	SemesterType["SPRING"] = "spring";
	SemesterType["SUMMER"] = "summer";
	SemesterType["UNKNOWN"] = "";
	return SemesterType;
}({});
let ContentType = /* @__PURE__ */ function(ContentType) {
	ContentType["NOTIFICATION"] = "notification";
	ContentType["FILE"] = "file";
	ContentType["HOMEWORK"] = "homework";
	ContentType["DISCUSSION"] = "discussion";
	ContentType["QUESTION"] = "question";
	ContentType["QUESTIONNAIRE"] = "questionnaire";
	return ContentType;
}({});
let CourseType = /* @__PURE__ */ function(CourseType) {
	CourseType["STUDENT"] = "student";
	CourseType["TEACHER"] = "teacher";
	return CourseType;
}({});
let HomeworkGradeLevel = /* @__PURE__ */ function(HomeworkGradeLevel) {
	/** 已阅 */
	HomeworkGradeLevel["CHECKED"] = "checked";
	HomeworkGradeLevel["A_PLUS"] = "A+";
	HomeworkGradeLevel["A"] = "A";
	HomeworkGradeLevel["A_MINUS"] = "A-";
	HomeworkGradeLevel["B_PLUS"] = "B+";
	/** 优秀 */
	HomeworkGradeLevel["DISTINCTION"] = "distinction";
	HomeworkGradeLevel["B"] = "B";
	HomeworkGradeLevel["B_MINUS"] = "B-";
	HomeworkGradeLevel["C_PLUS"] = "C+";
	HomeworkGradeLevel["C"] = "C";
	HomeworkGradeLevel["C_MINUS"] = "C-";
	HomeworkGradeLevel["G"] = "G";
	HomeworkGradeLevel["D_PLUS"] = "D+";
	HomeworkGradeLevel["D"] = "D";
	/** 免课 */
	HomeworkGradeLevel["EXEMPTED_COURSE"] = "exempted course";
	HomeworkGradeLevel["P"] = "P";
	HomeworkGradeLevel["EX"] = "EX";
	/** 免修 */
	HomeworkGradeLevel["EXEMPTION"] = "exemption";
	/** 通过 */
	HomeworkGradeLevel["PASS"] = "pass";
	/** 不通过 */
	HomeworkGradeLevel["FAILURE"] = "failure";
	HomeworkGradeLevel["W"] = "W";
	HomeworkGradeLevel["I"] = "I";
	/** 缓考 */
	HomeworkGradeLevel["INCOMPLETE"] = "incomplete";
	HomeworkGradeLevel["NA"] = "NA";
	HomeworkGradeLevel["F"] = "F";
	return HomeworkGradeLevel;
}({});
let HomeworkCompletionType = /* @__PURE__ */ function(HomeworkCompletionType) {
	HomeworkCompletionType[HomeworkCompletionType["INDIVIDUAL"] = 1] = "INDIVIDUAL";
	HomeworkCompletionType[HomeworkCompletionType["GROUP"] = 2] = "GROUP";
	return HomeworkCompletionType;
}({});
let HomeworkSubmissionType = /* @__PURE__ */ function(HomeworkSubmissionType) {
	HomeworkSubmissionType[HomeworkSubmissionType["WEB_LEARNING"] = 2] = "WEB_LEARNING";
	HomeworkSubmissionType[HomeworkSubmissionType["OFFLINE"] = 0] = "OFFLINE";
	return HomeworkSubmissionType;
}({});
let QuestionnaireDetailType = /* @__PURE__ */ function(QuestionnaireDetailType) {
	QuestionnaireDetailType["SINGLE"] = "dnx";
	QuestionnaireDetailType["MULTI"] = "dox";
	QuestionnaireDetailType["TEXT"] = "wd";
	return QuestionnaireDetailType;
}({});
let QuestionnaireType = /* @__PURE__ */ function(QuestionnaireType) {
	QuestionnaireType["VOTE"] = "tp";
	QuestionnaireType["FORM"] = "tb";
	QuestionnaireType["SURVEY"] = "wj";
	return QuestionnaireType;
}({});
let Language = /* @__PURE__ */ function(Language) {
	Language["ZH"] = "zh";
	Language["EN"] = "en";
	return Language;
}({});
// src/utils.ts
function parseSemesterType(n) {
	if (n === 1) return "fall";
	else if (n === 2) return "spring";
	else if (n === 3) return "summer";
	else return "";
}
const CONTENT_TYPE_MK_MAP = {
	["notification"]: "kcgg",
	["file"]: "kcwj",
	["homework"]: "kczy",
	["discussion"]: "",
	["question"]: "",
	["questionnaire"]: ""
};
function getMkFromType(type) {
	return `mk_${CONTENT_TYPE_MK_MAP[type] ?? "UNKNOWN"}`;
}
function decodeHTML(html) {
	const text = decodeHTML$1(html ?? "");
	return text.startsWith("ÂÃ©e") ? text.slice(5) : text.startsWith("ée") ? text.slice(3) : text.startsWith("ée") ? text.slice(2) : text;
}
function trimAndDefine(text) {
	if (text === void 0 || text === null) return;
	const trimmed = text.trim();
	return trimmed === "" ? void 0 : trimmed;
}
function trimAndDecode(text) {
	const trimmed = trimAndDefine(text);
	return trimmed === void 0 ? void 0 : decodeHTML(trimmed);
}
const GRADE_LEVEL_MAP = /* @__PURE__ */ new Map([
	[-100, "checked"],
	[-99, "A+"],
	[-98, "A"],
	[-92, "A-"],
	[-87, "B+"],
	[-85, "distinction"],
	[-82, "B"],
	[-78, "B-"],
	[-74, "C+"],
	[-71, "C"],
	[-68, "C-"],
	[-67, "G"],
	[-66, "D+"],
	[-64, "D"],
	[-65, "exempted course"],
	[-63, "pass"],
	[-62, "EX"],
	[-61, "exemption"],
	[-60, "pass"],
	[-59, "failure"],
	[-55, "W"],
	[-51, "I"],
	[-50, "incomplete"],
	[-31, "NA"],
	[-30, "F"]
]);
const JSONP_EXTRACTOR_NAME = "thu_learn_lib_jsonp_extractor";
function extractJSONPResult(body) {
	const prefix = `${JSONP_EXTRACTOR_NAME}(`;
	const end = body.lastIndexOf(")");
	if (!body.startsWith(prefix) || end < prefix.length) throw "invalid response";
	try {
		return JSON.parse(body.slice(prefix.length, end));
	} catch {
		throw "invalid response";
	}
}
function formatFileSize(size) {
	if (size < 1024) return `${size}B`;
	if (size < 1048576) return `${(size / 1024).toFixed(2)}K`;
	if (size < 0x40000000) return `${(size / 1024 / 1024).toFixed(2)}M`;
	return `${(size / 1024 / 1024 / 1024).toFixed(2)}G`;
}
const CONTENT_TYPE_MAP = /* @__PURE__ */ new Map([
	["notification", "KCGG"],
	["file", "KCKJ"],
	["homework", "KCZY"],
	["discussion", "KCTL"],
	["question", "KCDY"],
	["questionnaire", "KCWJ"]
]);
const CONTENT_TYPE_MAP_REVERSE = /* @__PURE__ */ new Map([
	[CONTENT_TYPE_MAP.get("notification"), "notification"],
	[CONTENT_TYPE_MAP.get("file"), "file"],
	[CONTENT_TYPE_MAP.get("homework"), "homework"],
	[CONTENT_TYPE_MAP.get("discussion"), "discussion"],
	[CONTENT_TYPE_MAP.get("question"), "question"],
	[CONTENT_TYPE_MAP.get("questionnaire"), "questionnaire"]
]);
const QNR_TYPE_MAP = /* @__PURE__ */ new Map([
	["投票", "tp"],
	["填表", "tb"],
	["问卷", "wj"]
]);
// src/urls.ts
const ID_PREFIX = "https://id.tsinghua.edu.cn";
const LEARN_PREFIX = "https://learn.tsinghua.edu.cn";
const REGISTRAR_PREFIX = "https://zhjw.cic.tsinghua.edu.cn";
const MAX_SIZE = 200;
const ID_LOGIN = `${ID_PREFIX}/do/off/ui/auth/login/form/bb5df85216504820be7bba2b0ae1535b/0`;
const ID_LOGOUT = `${ID_PREFIX}/logout`;
const ID_LOGIN_CHECK = `${ID_PREFIX}/do/off/ui/auth/login/check`;
const ID_LOGIN_CHECK_SINGLE = `${ID_PREFIX}/do/off/ui/auth/login/checkSingle`;
const LEARN_AUTH_ROAM = (ticket) => `${LEARN_PREFIX}/b/j_spring_security_thauth_roaming_entry?ticket=${ticket}`;
const LEARN_LOGOUT = `${LEARN_PREFIX}/f/j_spring_security_logout`;
const LEARN_HOMEPAGE = (courseType) => {
	if (courseType === "student") return `${LEARN_PREFIX}/f/wlxt/index/course/student/`;
	else return `${LEARN_PREFIX}/f/wlxt/index/course/teacher/`;
};
const LEARN_STUDENT_COURSE_LIST_PAGE = `${LEARN_PREFIX}/f/wlxt/index/course/student/`;
const LEARN_SEMESTER_LIST = (courseType) => courseType == "teacher" ? `${LEARN_PREFIX}/b/kc/v_wlkc_jsb_jbxxb/queryxnxq` : `${LEARN_PREFIX}/b/wlxt/kc/v_wlkc_xs_xktjb_coassb/queryxnxq`;
const LEARN_CURRENT_SEMESTER = `${LEARN_PREFIX}/b/kc/zhjw_v_code_xnxq/getCurrentAndNextSemester`;
const LEARN_COURSE_LIST = (semester, courseType, lang, coCourseIndex) => courseType === "student" ? `${LEARN_PREFIX}/b/wlxt/kc/v_wlkc_xs_xkb_kcb_extend/student/loadCourseBySemesterId/${semester}/${lang}` : `${LEARN_PREFIX}/b/kc/v_wlkc_kcb/queryAsorCoCourseList/${semester}/${coCourseIndex}`;
const LEARN_COURSE_PAGE = (courseID, courseType) => `${LEARN_PREFIX}/f/wlxt/index/course/${courseType}/course?wlkcid=${courseID}`;
const LEARN_COURSE_TIME_LOCATION = (courseID) => `${LEARN_PREFIX}/b/kc/v_wlkc_xk_sjddb/detail?id=${courseID}`;
const LEARN_FILE_LIST = (courseID, courseType) => courseType === "student" ? `${LEARN_PREFIX}/b/wlxt/kj/wlkc_kjxxb/student/kjxxbByWlkcidAndSizeForStudent?wlkcid=${courseID}&size=${MAX_SIZE}` : `${LEARN_PREFIX}/b/wlxt/kj/v_kjxxb_wjwjb/teacher/queryByWlkcid?wlkcid=${courseID}&size=${MAX_SIZE}`;
const LEARN_FILE_CATEGORY_LIST = (courseID, courseType) => `${LEARN_PREFIX}/b/wlxt/kj/wlkc_kjflb/${courseType}/pageList?wlkcid=${courseID}`;
const LEARN_FILE_LIST_BY_CATEGORY_STUDENT = (courseID, categoryId) => `${LEARN_PREFIX}/b/wlxt/kj/wlkc_kjxxb/student/kjxxb/${courseID}/${categoryId}`;
const LEARN_FILE_LIST_BY_CATEGORY_TEACHER = `${LEARN_PREFIX}/b/wlxt/kj/v_kjxxb_wjwjb/teacher/pageList`;
const LEARN_FILE_LIST_BY_CATEGORY_TEACHER_FORM_DATA = (courseID, categoryId) => {
	const form = new FormData$1();
	form.append("aoData", JSON.stringify([{
		name: "wlkcid",
		value: courseID
	}, {
		name: "kjflid",
		value: categoryId
	}]));
	return form;
};
const LEARN_FILE_DOWNLOAD = (fileID, courseType) => `${LEARN_PREFIX}/b/wlxt/kj/wlkc_kjxxb/${courseType}/downloadFile?sfgk=0&wjid=${fileID}`;
const LEARN_FILE_PREVIEW = (type, fileID, courseType, firstPageOnly = false) => `${LEARN_PREFIX}/f/wlxt/kc/wj_wjb/${courseType}/beforePlay?wjid=${fileID}&mk=${getMkFromType(type)}&browser=-1&sfgk=0&pageType=${firstPageOnly ? "first" : "all"}`;
const LEARN_NOTIFICATION_LIST = (courseType, expired) => `${LEARN_PREFIX}/b/wlxt/kcgg/wlkc_ggb/${courseType === "student" ? "student/pageListXsby" : "teacher/pageListby"}${expired ? "Ygq" : "Wgq"}`;
const LEARN_NOTIFICATION_DETAIL = (courseID, notificationID, courseType) => courseType === "student" ? `${LEARN_PREFIX}/f/wlxt/kcgg/wlkc_ggb/student/beforeViewXs?wlkcid=${courseID}&id=${notificationID}` : `${LEARN_PREFIX}/f/wlxt/kcgg/wlkc_ggb/teacher/beforeViewJs?wlkcid=${courseID}&id=${notificationID}`;
const LEARN_NOTIFICATION_EDIT = (courseType) => `${LEARN_PREFIX}/b/wlxt/kcgg/wlkc_ggb/${courseType}/editKcgg`;
const LEARN_HOMEWORK_LIST_NEW = `${LEARN_PREFIX}/b/wlxt/kczy/zy/student/zyListWj`;
const LEARN_HOMEWORK_LIST_SUBMITTED = `${LEARN_PREFIX}/b/wlxt/kczy/zy/student/zyListYjwg`;
const LEARN_HOMEWORK_LIST_GRADED = `${LEARN_PREFIX}/b/wlxt/kczy/zy/student/zyListYpg`;
const LEARN_HOMEWORK_LIST_EXCELLENT = `${LEARN_PREFIX}/b/wlxt/kczy/zy/student/yxzylist`;
const LEARN_HOMEWORK_LIST_SOURCE = [
	{
		url: LEARN_HOMEWORK_LIST_NEW,
		status: {
			submitted: false,
			graded: false
		}
	},
	{
		url: LEARN_HOMEWORK_LIST_SUBMITTED,
		status: {
			submitted: true,
			graded: false
		}
	},
	{
		url: LEARN_HOMEWORK_LIST_GRADED,
		status: {
			submitted: true,
			graded: true
		}
	}
];
const LEARN_HOMEWORK_PAGE = (courseID, id) => `${LEARN_PREFIX}/f/wlxt/kczy/zy/student/viewCj?wlkcid=${courseID}&xszyid=${id}`;
const LEARN_HOMEWORK_EXCELLENT_PAGE = (courseID, id) => `${LEARN_PREFIX}/f/wlxt/kczy/zy/student/viewYxzy?wlkcid=${courseID}&xszyid=${id}`;
const LEARN_HOMEWORK_DETAIL = `${LEARN_PREFIX}/b/wlxt/kczy/zy/student/detail`;
const LEARN_HOMEWORK_DETAIL_FORM_DATA = (baseId) => {
	const form = new FormData$1();
	form.append("id", baseId);
	return form;
};
const LEARN_HOMEWORK_DOWNLOAD = (courseID, attachmentID) => `${LEARN_PREFIX}/b/wlxt/kczy/zy/student/downloadFile/${courseID}/${attachmentID}`;
const LEARN_HOMEWORK_SUBMIT_PAGE = (courseID, id) => `${LEARN_PREFIX}/f/wlxt/kczy/zy/student/tijiao?wlkcid=${courseID}&xszyid=${id}`;
const LEARN_HOMEWORK_SUBMIT = `${LEARN_PREFIX}/b/wlxt/kczy/zy/student/tjzy`;
const LEARN_HOMEWORK_SUBMIT_FORM_DATA = (id, content = "", attachment, removeAttachment = false) => {
	const form = new FormData$1();
	form.append("xszyid", id);
	form.append("zynr", content ?? "");
	if (attachment) form.append("fileupload", attachment.content, attachment.filename);
	else form.append("fileupload", "undefined");
	if (removeAttachment) form.append("isDeleted", "1");
	else form.append("isDeleted", "0");
	return form;
};
const LEARN_HOMEWORK_LIST_TEACHER = `${LEARN_PREFIX}/b/wlxt/kczy/zy/teacher/pageList`;
const LEARN_HOMEWORK_DETAIL_TEACHER = (courseID, homeworkID) => `${LEARN_PREFIX}/f/wlxt/kczy/xszy/teacher/beforePageList?zyid=${homeworkID}&wlkcid=${courseID}`;
const LEARN_DISCUSSION_LIST = (courseID, courseType) => `${LEARN_PREFIX}/b/wlxt/bbs/bbs_tltb/${courseType}/kctlList?wlkcid=${courseID}&size=${MAX_SIZE}`;
const LEARN_DISCUSSION_BOARD_LIST = (courseID, courseType) => `${LEARN_PREFIX}/b/wlxt/bbs/bbs_bqb/${courseType}/bqListByWlkcid?wlkcid=${courseID}`;
const LEARN_DISCUSSION_BOARD_LIST_FORM_DATA = (courseID) => {
	const form = new FormData$1();
	form.append("wlkcid", courseID);
	return form;
};
const LEARN_DISCUSSION_DETAIL = (courseID, boardID, discussionID, courseType, tabId = 1) => `${LEARN_PREFIX}/f/wlxt/bbs/bbs_tltb/${courseType}/viewTlById?wlkcid=${courseID}&id=${discussionID}&tabbh=${tabId}&bqid=${boardID}`;
const LEARN_QUESTION_LIST_ANSWERED = (courseID, courseType) => `${LEARN_PREFIX}/b/wlxt/bbs/bbs_tltb/${courseType}/kcdyList?wlkcid=${courseID}&size=${MAX_SIZE}`;
const LEARN_QUESTION_DETAIL = (courseID, questionID, courseType) => courseType === "student" ? `${LEARN_PREFIX}/f/wlxt/bbs/bbs_kcdy/student/viewDyById?wlkcid=${courseID}&id=${questionID}` : `${LEARN_PREFIX}/f/wlxt/bbs/bbs_kcdy/teacher/beforeEditDy?wlkcid=${courseID}&id=${questionID}`;
const LEARN_QNR_LIST_ONGOING = `${LEARN_PREFIX}/b/wlxt/kcwj/wlkc_wjb/student/pageListWks`;
const LEARN_QNR_LIST_ENDED = `${LEARN_PREFIX}/b/wlxt/kcwj/wlkc_wjb/student/pageListYjs`;
/** Note: This page is accessible even with an invalid `qnrID` as long as you have access to the given `courseID`. */
const LEARN_QNR_SUBMIT_PAGE = (courseID, qnrID, type) => `${LEARN_PREFIX}/f/wlxt/kcwj/wlkc_wjb/student/beforeAdd?wlkcid=${courseID}&wjid=${qnrID}&wjlx=${type}&jswj=no`;
const LEARN_QNR_DETAIL = `${LEARN_PREFIX}/b/wlxt/kcwj/wlkc_wjb/student/getWjnr`;
const LEARN_QNR_DETAIL_FORM = (courseID, qnrID) => {
	const form = new FormData$1();
	form.append("wlkcid", courseID);
	form.append("wjid", qnrID);
	return form;
};
const LEARN_STUDENT_LIST = `${LEARN_PREFIX}/b/wlxt/qz/v_wlkc_qzcyb/xsxx/teacher/pageXsList`;
const LEARN_STUDENT_LIST_FORM_DATA = (courseID) => {
	const form = new FormData$1();
	form.append("aoData", JSON.stringify([{
		name: "wlkcid",
		value: courseID
	}]));
	return form;
};
const WebsiteShowLanguage = {
	["zh"]: "zh_CN",
	["en"]: "en_US"
};
const LEARN_WEBSITE_LANGUAGE = (lang) => `${LEARN_PREFIX}/f/wlxt/common/language?websiteShowLanguage=${WebsiteShowLanguage[lang]}`;
const LEARN_FAVORITE_ADD = (type, id) => `${LEARN_PREFIX}/b/xt/wlkc_xsscb/student/add?ywid=${id}&ywlx=${CONTENT_TYPE_MAP.get(type)}`;
const LEARN_FAVORITE_REMOVE = (id) => `${LEARN_PREFIX}/b/xt/wlkc_xsscb/student/delete?ywid=${id}`;
const LEARN_FAVORITE_LIST = (type) => `${LEARN_PREFIX}/b/xt/wlkc_xsscb/student/pageList?ywlx=${type ? CONTENT_TYPE_MAP.get(type) : "ALL"}`;
const LEARN_FAVORITE_PIN = `${LEARN_PREFIX}/b/xt/wlkc_xsscb/student/addZd`;
const LEARN_FAVORITE_UNPIN = `${LEARN_PREFIX}/b/xt/wlkc_xsscb/student/delZd`;
const LEARN_FAVORITE_PIN_UNPIN_FORM_DATA = (id) => {
	const form = new FormData$1();
	form.append("ywid", id);
	return form;
};
const LEARN_COMMENT_SET = `${LEARN_PREFIX}/b/wlxt/xt/wlkc_xsbjb/add`;
const LEARN_COMMENT_SET_FORM_DATA = (type, id, content) => {
	const form = new FormData$1();
	form.append("ywlx", CONTENT_TYPE_MAP.get(type) ?? "");
	form.append("ywid", id);
	form.append("bznr", content);
	return form;
};
const LEARN_COMMENT_LIST = (type) => `${LEARN_PREFIX}/b/wlxt/xt/wlkc_xsbjb/student/pageList?ywlx=${type ? CONTENT_TYPE_MAP.get(type) : "ALL"}`;
const LEARN_PAGE_LIST_FORM_DATA = (courseID) => {
	const form = new FormData$1();
	form.append("aoData", JSON.stringify(courseID ? [{
		name: "wlkcid",
		value: courseID
	}] : []));
	return form;
};
const LEARN_SORT_COURSES = `${LEARN_PREFIX}/b/wlxt/kc/wlkc_kcpxb/addorUpdate`;
const REGISTRAR_TICKET_FORM_DATA = () => {
	const form = new FormData$1();
	form.append("appId", "ALL_ZHJW");
	return form;
};
const REGISTRAR_TICKET = `${LEARN_PREFIX}/b/wlxt/common/auth/gnt`;
const REGISTRAR_AUTH = (ticket) => `${REGISTRAR_PREFIX}/j_acegi_login.do?url=/&ticket=${ticket}`;
const REGISTRAR_CALENDAR = (startDate, endDate, graduate = false, callbackName = "unknown") => `${REGISTRAR_PREFIX}/jxmh_out.do?m=${graduate ? "yjs" : "bks"}_jxrl_all&p_start_date=${startDate}&p_end_date=${endDate}&jsoncallback=${callbackName}`;
// src/index.ts
const CHEERIO_CONFIG = { xml: { decodeEntities: false } };
const $ = (html) => {
	return cheerio.load(html, CHEERIO_CONFIG);
};
const noLogin = (res) => res.url.includes("login_timeout") || res.status === 403;
const YES = "是";
/** add CSRF token to any request URL as parameters */
const addCSRFTokenToUrl = (url, token) => {
	const newUrl = new URL(url);
	newUrl.searchParams.set("_csrf", token);
	return newUrl.toString();
};
/** the main helper class */
var Learn2018Helper = class {
	#provider;
	#twoFactorHandler;
	#fetch = makeFetch();
	#csrfToken = "";
	#lang = "zh";
	#fetchWithToken = async (input, init) => {
		if (this.#csrfToken === "") await this.login();
		const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
		const resp = await this.#fetch(addCSRFTokenToUrl(url, this.#csrfToken), init);
		if (!noLogin(resp)) return resp;
		await this.login();
		const resp2 = await this.#fetch(addCSRFTokenToUrl(url, this.#csrfToken), init);
		if (noLogin(resp2)) throw new ApiError("not logged in or login timeout");
		else if (resp2.status !== 200) throw new ApiError("unexpected status", {
			code: resp2.status,
			text: resp2.statusText
		});
		else return resp2;
	};
	/** you can provide a CookieJar and / or CredentialProvider in the configuration */
	constructor(config) {
		this.previewFirstPage = config?.generatePreviewUrlForFirstPage ?? true;
		this.#provider = config?.provider;
		this.#twoFactorHandler = config?.twoFactorHandler;
		if (config?.cookieJar) this.#fetch = makeFetch(config.cookieJar);
	}
	/** get a reference to the internal cookie jar (for persistence) */
	getCookieJar() {
		return this.#fetch.jar;
	}
	/** get the internal cookie-carrying fetch (for out-of-band auth flows sharing this session) */
	getFetch() {
		return this.#fetch;
	}
	/** fetch CSRF token from helper (invalid after login / re-login), might be '' if not logged in */
	getCSRFToken() {
		return this.#csrfToken;
	}
	/** fetch any url using CSRF token and cookie from helper */
	fetchWithToken(input, init) {
		return this.#fetchWithToken(input, init);
	}
	/** manually set CSRF token (useful when you want to reuse previous token) */
	setCSRFToken(csrfToken) {
		this.#csrfToken = csrfToken;
	}
	async fetchCSRFToken() {
		const courseListPageSource = await (await this.#fetch(LEARN_STUDENT_COURSE_LIST_PAGE)).text();
		const tokenMatches = [...courseListPageSource.matchAll(/^.*&_csrf=(\S*)".*$/gm)];
		if (tokenMatches.length === 0) throw new ApiError("invalid response", "cannot fetch CSRF token from source");
		this.#csrfToken = tokenMatches[0][1];
		const langMatches = [...courseListPageSource.matchAll(/<script src="\/f\/wlxt\/common\/languagejs\?lang=(zh|en)"><\/script>/g)];
		if (langMatches.length !== 0) this.#lang = langMatches[0][1];
	}
	/** login is necessary if you do not provide a `CredentialProvider` */
	async login(username, password, fingerPrint, fingerGenPrint, fingerGenPrint3) {
		try {
			await this.fetchCSRFToken();
			return;
		} catch {}
		if ((!username || !password || !fingerPrint || !fingerGenPrint || !fingerGenPrint3) && this.#provider) {
			const credential = await this.#provider();
			username ??= credential.username;
			password ??= credential.password;
			fingerPrint ??= credential.fingerPrint;
			fingerGenPrint ??= credential.fingerGenPrint;
			fingerGenPrint3 ??= credential.fingerGenPrint3;
		}
		if (!fingerPrint) throw new ApiError("no credential provided");
		const loginHtml = await (await this.#fetch(ID_LOGIN)).text();
		let resp;
		if (loginHtml.includes("checkSingle")) {
			const form = new FormData();
			form.append("i_rememberme", "on");
			form.append("fingerPrint", fingerPrint);
			form.append("fingerGenPrint", fingerGenPrint ?? "");
			resp = await this.#fetch(ID_LOGIN_CHECK_SINGLE, {
				method: "POST",
				body: form
			});
		} else {
			if (!username || !password) throw new ApiError("no credential provided");
			if (loginHtml.includes(`$("#c_code").removeClass('hidden');`)) throw new ApiError("captcha required");
			const sm2publicKey = $(loginHtml)("#sm2publicKey").text().trim();
			const form = new FormData();
			form.append("i_user", username);
			form.append("i_pass", `04${sm2.doEncrypt(password, sm2publicKey)}`);
			form.append("singleLogin", "on");
			form.append("fingerPrint", fingerPrint);
			form.append("fingerGenPrint", fingerGenPrint ?? "");
			form.append("fingerGenPrint3", fingerGenPrint3 ?? "");
			form.append("i_captcha", "");
			resp = await this.#fetch(ID_LOGIN_CHECK, {
				method: "POST",
				body: form
			});
		}
		await this.#finishIdLogin(resp);
	}
	/**
	* login() 的公共尾部：二次认证 hook → 锚点 ticket → 漫游进 learn → CSRF 探活。
	* （本地补丁 #6：供 loginWithPasskey / resumeLoginFromUrl 复用）
	*/
	async #finishIdLogin(resp) {
		let html = await resp.text();
		if (html.includes("二次认证")) {
			if (!this.#twoFactorHandler) throw new ApiError("double authentication required");
			html = await this.#twoFactorHandler(this.#fetch);
		}
		if (html.split("$(\"#c_note\").show();").length - 1 > 3) throw new ApiError("bad credential");
		const redirectUrl = $(html)("a").attr("href");
		if (!redirectUrl) throw new ApiError("could not fetch ticket from id.tsinghua.edu.cn");
		const ticket = redirectUrl.split("=").slice(-1)[0];
		if ((await this.#fetch(/^https:\/\/learn\.tsinghua\.edu\.cn\//.test(redirectUrl) ? redirectUrl : LEARN_AUTH_ROAM(ticket))).ok !== true) throw new ApiError("could not roam to learn.tsinghua.edu.cn");
		await this.fetchCSRFToken();
	}
	/**
	* （本地补丁 #6）Passkey 无密码登录：外部已通过 /api/webauthn/login/verify
	* 完成验证后调用。i_pass 提交的是 SM2(用户名)（学校侧约定，见登录页 webAuthnLogin.js）。
	*/
	async loginWithPasskey(username, fingerPrint, fingerGenPrint, fingerGenPrint3) {
		try {
			await this.fetchCSRFToken();
			return;
		} catch {}
		const loginHtml = await (await this.#fetch(ID_LOGIN)).text();
		if (loginHtml.includes(`$("#c_code").removeClass('hidden');`)) throw new ApiError("captcha required");
		if (loginHtml.includes("checkSingle")) {
			const f = new FormData();
			f.append("i_rememberme", "on");
			f.append("fingerPrint", fingerPrint);
			f.append("fingerGenPrint", fingerGenPrint ?? "");
			await this.#finishIdLogin(await this.#fetch(ID_LOGIN_CHECK_SINGLE, {
				method: "POST",
				body: f
			}));
			return;
		}
		const sm2publicKey = $(loginHtml)("#sm2publicKey").text().trim();
		if (!sm2publicKey) throw new ApiError("invalid response", "no sm2 public key on login page");
		const form = new FormData();
		form.append("i_user", username);
		form.append("i_pass", `04${sm2.doEncrypt(username, sm2publicKey)}`);
		form.append("singleLogin", "on");
		form.append("fingerPrint", fingerPrint);
		form.append("fingerGenPrint", fingerGenPrint ?? "");
		form.append("fingerGenPrint3", fingerGenPrint3 ?? "");
		form.append("i_captcha", "");
		const resp = await this.#fetch(ID_LOGIN_CHECK, {
			method: "POST",
			body: form
		});
		await this.#finishIdLogin(resp);
	}
	/**
	* （本地补丁 #7）用内部 cookie 会话请求任意 URL。
	* 供实名认证二维码、WebAuthn 等外部登录流程共享同一会话。
	*/
	fetchWithSession(url, init) {
		return this.#fetch(url, init);
	}
	/**
	* （本地补丁 #6）实名认证扫码：外部轮询拿到回调 URL 后调用。
	* 先尝试 CSRF 探活（回调可能已直接漫游进 learn），否则按登录响应锚点收尾。
	*/
	async resumeLoginFromUrl(url) {
		const resp = await this.#fetch(url);
		try {
			await this.fetchCSRFToken();
			return;
		} catch {}
		await this.#finishIdLogin(resp);
	}
	/** logout (to make everyone happy) */
	async logout(all = true) {
		await this.#fetch(LEARN_LOGOUT, { method: "POST" });
		if (all) await this.#fetch(ID_LOGOUT);
	}
	/** get user's name and department */
	async getUserInfo(courseType = "student") {
		const content = await (await this.#fetchWithToken(LEARN_HOMEPAGE(courseType))).text();
		const dom = $(content);
		return {
			name: dom("a.user-log").text().trim(),
			department: dom(".fl.up-img-info p:nth-child(2) label").text().trim()
		};
	}
	/**
	* Get calendar items during the specified period (in yyyymmdd format).
	* @param startDate start date (inclusive)
	* @param endDate end date (inclusive)
	* If the API returns any error, this function will throw `FailReason.INVALID_RESPONSE`,
	* and we currently observe a limit of no more that 29 days.
	* Otherwise it will return the parsed data (might be empty if the period is too far away from now)
	*/
	async getCalendar(startDate, endDate, graduate = false) {
		let ticket = await (await this.#fetchWithToken(REGISTRAR_TICKET, {
			method: "POST",
			body: REGISTRAR_TICKET_FORM_DATA()
		})).text();
		ticket = ticket.substring(1, ticket.length - 1);
		await this.#fetch(REGISTRAR_AUTH(ticket));
		const response = await this.#fetchWithToken(REGISTRAR_CALENDAR(startDate, endDate, graduate, JSONP_EXTRACTOR_NAME));
		if (!response.ok) throw new ApiError("invalid response");
		const result = extractJSONPResult(await response.text());
		if (!Array.isArray(result)) throw new ApiError("invalid response", result);
		return result.map((i) => ({
			location: i.dd,
			status: i.fl,
			startTime: i.kssj,
			endTime: i.jssj,
			date: i.nq,
			courseName: i.nr
		}));
	}
	async getSemesterIdList(courseType = "student") {
		const json = await (await this.#fetchWithToken(LEARN_SEMESTER_LIST(courseType))).json();
		if (!Array.isArray(json)) throw new ApiError("invalid response", json);
		return json.filter((s) => s != null);
	}
	async getCurrentSemester() {
		const json = await (await this.#fetchWithToken(LEARN_CURRENT_SEMESTER)).json();
		if (json.message !== "success") throw new ApiError("invalid response", json);
		const result = json.result;
		return {
			id: result.id,
			startDate: new Date(result.kssj),
			endDate: new Date(result.jssj),
			startYear: Number(result.xnxq.slice(0, 4)),
			endYear: Number(result.xnxq.slice(5, 9)),
			type: parseSemesterType(Number(result.xnxq.slice(10, 11)))
		};
	}
	/** get all courses in the specified semester */
	async getCourseList(semesterID, courseType = "student") {
		const coCourseIndexCount = courseType === "student" ? 1 : 2;
		const promises = [];
		for (let coCourseIndex = 0; coCourseIndex < coCourseIndexCount; coCourseIndex++) {
			const json = await (await this.#fetchWithToken(LEARN_COURSE_LIST(semesterID, courseType, this.#lang, coCourseIndex))).json();
			if (json.message !== "success" || !Array.isArray(json.resultList)) throw new ApiError("invalid response", json);
			const result = json.resultList ?? [];
			promises.push(...result.map(async (c) => {
				let timeAndLocation = [];
				try {
					timeAndLocation = await (await this.#fetchWithToken(LEARN_COURSE_TIME_LOCATION(c.wlkcid))).json();
				} catch {}
				return {
					id: c.wlkcid,
					name: decodeHTML(c.zywkcm),
					chineseName: decodeHTML(c.kcm),
					englishName: decodeHTML(c.ywkcm),
					timeAndLocation,
					url: LEARN_COURSE_PAGE(c.wlkcid, courseType),
					teacherName: c.jsm ?? "",
					teacherNumber: c.jsh,
					courseNumber: c.kch,
					courseIndex: Number(c.kxh),
					courseType
				};
			}));
		}
		return Promise.all(promises);
	}
	/**
	* Get certain type of content of all specified courses.
	* It actually wraps around other `getXXX` functions. You can ignore the failure caused by certain courses.
	*/
	async getAllContents(courseIDs, type, courseType = "student", allowFailure = false) {
		const fetchContentForCourse = (type, id, courseType) => {
			switch (type) {
				case "notification": return this.getNotificationList(id, courseType);
				case "file": return this.getFileList(id, courseType);
				case "homework": return this.getHomeworkList(id);
				case "discussion": return this.getDiscussionList(id, courseType);
				case "question": return this.getAnsweredQuestionList(id, courseType);
				case "questionnaire": return this.getQuestionnaireList(id);
				default: throw new ApiError("not implemented", "Unknown content type");
			}
		};
		const contents = {};
		const results = await Promise.allSettled(courseIDs.map(async (id) => {
			contents[id] = await fetchContentForCourse(type, id, courseType);
		}));
		if (!allowFailure) {
			for (const r of results) if (r.status === "rejected") throw new ApiError("invalid response", { reason: r.reason });
		}
		return contents;
	}
	/** Get all notifications （课程公告） of the specified course. */
	async getNotificationList(courseID, courseType = "student") {
		return Promise.all([this.getNotificationListKind(courseID, courseType, false), this.getNotificationListKind(courseID, courseType, true)]).then((r) => r.flat());
	}
	async getNotificationListKind(courseID, courseType, expired) {
		const json = await (await this.#fetchWithToken(LEARN_NOTIFICATION_LIST(courseType, expired), {
			method: "POST",
			body: LEARN_PAGE_LIST_FORM_DATA(courseID)
		})).json();
		if (json.result !== "success") throw new ApiError("invalid response", json);
		const result = json.object?.aaData ?? json.object?.resultsList ?? [];
		return Promise.all(result.map(async (n) => {
			const notification = {
				id: n.ggid,
				content: decodeHTML(Base64.decode(n.ggnr ?? "")),
				title: decodeHTML(n.bt),
				url: LEARN_NOTIFICATION_DETAIL(courseID, n.ggid, courseType),
				publisher: n.fbrxm,
				hasRead: n.sfyd === YES,
				markedImportant: Number(n.sfqd) === 1,
				publishTime: new Date(n.fbsj && typeof n.fbsj === "string" ? n.fbsj : n.fbsjStr),
				expireTime: n.jzsj ? new Date(n.jzsj) : void 0,
				isFavorite: n.sfsc === YES,
				comment: n.bznr ?? void 0
			};
			let detail = {};
			const attachmentName = courseType === "student" ? n.fjmc : n.fjbt;
			if (attachmentName) detail = await this.parseNotificationDetail(courseID, notification.id, courseType, attachmentName);
			return {
				...notification,
				...detail
			};
		}));
	}
	/** Get all files （课程文件） of the specified course. */
	async getFileList(courseID, courseType = "student") {
		const json = await (await this.#fetchWithToken(LEARN_FILE_LIST(courseID, courseType))).json();
		if (json.result !== "success") throw new ApiError("invalid response", json);
		let result = [];
		if (Array.isArray(json.object?.resultsList)) result = json.object.resultsList;
		else if (Array.isArray(json.object)) result = json.object;
		const categories = new Map((await this.getFileCategoryList(courseID, courseType)).map((c) => [c.id, c]));
		return result.map((f) => {
			const title = decodeHTML(f.bt);
			const fileId = f.wjid;
			const uploadTime = new Date(f.scsj);
			const downloadUrl = LEARN_FILE_DOWNLOAD(fileId, courseType);
			const previewUrl = LEARN_FILE_PREVIEW("file", fileId, courseType, this.previewFirstPage);
			return {
				id: f.kjxxid,
				fileId,
				category: categories.get(f.kjflid),
				title,
				description: decodeHTML(f.ms),
				rawSize: f.wjdx,
				size: f.fileSize,
				uploadTime,
				publishTime: uploadTime,
				downloadUrl,
				previewUrl,
				isNew: f.isNew ?? false,
				markedImportant: f.sfqd === 1,
				visitCount: f.xsllcs ?? f.llcs ?? 0,
				downloadCount: f.xzcs ?? 0,
				fileType: f.wjlx,
				remoteFile: {
					id: fileId,
					name: title,
					downloadUrl,
					previewUrl,
					size: f.fileSize
				}
			};
		});
	}
	/** Get file categories of the specified course. */
	async getFileCategoryList(courseID, courseType = "student") {
		const json = await (await this.#fetchWithToken(LEARN_FILE_CATEGORY_LIST(courseID, courseType))).json();
		if (json.result !== "success") throw new ApiError("invalid response", json);
		return (json.object?.rows ?? []).map((c) => ({
			id: c.kjflid,
			title: decodeHTML(c.bt),
			creationTime: new Date(c.czsj)
		}));
	}
	/**
	* Get all files of the specified category of the specified course.
	* Note: this cannot get correct `visitCount` and `downloadCount` for student
	*/
	async getFileListByCategory(courseID, categoryId, courseType = "student") {
		if (courseType === "student") {
			const json = await (await this.#fetchWithToken(LEARN_FILE_LIST_BY_CATEGORY_STUDENT(courseID, categoryId))).json();
			if (json.result !== "success") throw new ApiError("invalid response", json);
			return (json.object ?? []).map((f) => {
				const fileId = f[7];
				const title = decodeHTML(f[1]);
				const rawSize = f[9];
				const size = formatFileSize(rawSize);
				const downloadUrl = LEARN_FILE_DOWNLOAD(fileId, courseType);
				const previewUrl = LEARN_FILE_PREVIEW("file", fileId, courseType, this.previewFirstPage);
				return {
					id: f[0],
					fileId,
					title,
					description: decodeHTML(f[5]),
					rawSize,
					size,
					uploadTime: new Date(f[6]),
					publishTime: new Date(f[10]),
					downloadUrl,
					previewUrl,
					isNew: f[8] === 1,
					markedImportant: f[2] === 1,
					visitCount: 0,
					downloadCount: 0,
					fileType: f[13],
					remoteFile: {
						id: fileId,
						name: title,
						downloadUrl,
						previewUrl,
						size
					},
					isFavorite: f[11],
					comment: f[14] ?? void 0
				};
			});
		} else {
			const json = await (await this.#fetchWithToken(LEARN_FILE_LIST_BY_CATEGORY_TEACHER, {
				method: "POST",
				body: LEARN_FILE_LIST_BY_CATEGORY_TEACHER_FORM_DATA(courseID, categoryId)
			})).json();
			if (json.result !== "success") throw new ApiError("invalid response", json);
			return (json.object.aaData ?? []).map((f) => {
				const title = decodeHTML(f.bt);
				const fileId = f.wjid;
				const uploadTime = new Date(f.scsj);
				const downloadUrl = LEARN_FILE_DOWNLOAD(fileId, courseType);
				const previewUrl = LEARN_FILE_PREVIEW("file", fileId, courseType, this.previewFirstPage);
				return {
					id: f.kjxxid,
					fileId,
					title,
					description: decodeHTML(f.ms),
					rawSize: f.wjdx,
					size: f.fileSize,
					uploadTime,
					publishTime: uploadTime,
					downloadUrl,
					previewUrl,
					isNew: f.isNew ?? false,
					markedImportant: f.sfqd === 1,
					visitCount: f.xsllcs ?? f.llcs ?? 0,
					downloadCount: f.xzcs ?? 0,
					fileType: f.wjlx,
					remoteFile: {
						id: fileId,
						name: title,
						downloadUrl,
						previewUrl,
						size: f.fileSize
					}
				};
			});
		}
	}
	async getHomeworkList(courseID, courseType = "student") {
		if (courseType === "teacher") {
			const json = await (await this.#fetchWithToken(LEARN_HOMEWORK_LIST_TEACHER, {
				method: "POST",
				body: LEARN_PAGE_LIST_FORM_DATA(courseID)
			})).json();
			if (json.result !== "success") throw new ApiError("invalid response", json);
			return (json.object?.aaData ?? []).map((d) => ({
				id: d.zyid,
				index: d.wz,
				title: decodeHTML(d.bt),
				description: d.nr ? decodeHTML(Base64.decode(d.nr)) : "",
				publisherId: d.fbr,
				publishTime: new Date(d.fbsj),
				startTime: new Date(d.kssj),
				deadline: new Date(d.jzsj),
				lateSubmissionDeadline: d.bjjzsj ? new Date(d.bjjzsj) : void 0,
				url: LEARN_HOMEWORK_DETAIL_TEACHER(courseID, d.zyid),
				completionType: d.zywcfs,
				submissionType: d.zytjfs,
				gradedCount: d.ypys,
				submittedCount: d.yjs,
				unsubmittedCount: d.wjs
			}));
		} else return Promise.all(LEARN_HOMEWORK_LIST_SOURCE.map((s) => this.getHomeworkListAtUrl(courseID, s.url, s.status))).then((r) => r.flat());
	}
	/** Get all discussions （课程讨论） of the specified course. */
	async getDiscussionList(courseID, courseType = "student") {
		const json = await (await this.#fetchWithToken(LEARN_DISCUSSION_LIST(courseID, courseType))).json();
		if (json.result !== "success") throw new ApiError("invalid response", json);
		return (json.object?.resultsList ?? []).map((d) => ({
			...this.parseDiscussionBase(d),
			boardId: d.bqid,
			url: LEARN_DISCUSSION_DETAIL(d.wlkcid, d.bqid, d.id, courseType)
		}));
	}
	/** Get all discussion boards（课程讨论区）of the specified course. */
	async getDiscussionBoardList(courseID, courseType = "student") {
		return (await (await this.#fetchWithToken(LEARN_DISCUSSION_BOARD_LIST(courseID, courseType), {
			method: "POST",
			body: LEARN_DISCUSSION_BOARD_LIST_FORM_DATA(courseID)
		})).json() ?? []).map((d) => ({
			boardId: d.bqid,
			title: d.title
		}));
	}
	/**
	* Get all notifications （课程答疑） of the specified course.
	* The student version supports only answered questions, while the teacher version supports all questions.
	*/
	async getAnsweredQuestionList(courseID, courseType = "student") {
		const json = await (await this.#fetchWithToken(LEARN_QUESTION_LIST_ANSWERED(courseID, courseType))).json();
		if (json.result !== "success") throw new ApiError("invalid response", json);
		return (json.object?.resultsList ?? []).map((q) => ({
			...this.parseDiscussionBase(q),
			question: Base64.decode(q.wtnr),
			url: LEARN_QUESTION_DETAIL(q.wlkcid, q.id, courseType)
		}));
	}
	/**
	* Get all questionnaires （课程问卷/QNR） of the specified course.
	*/
	async getQuestionnaireList(courseID) {
		return Promise.all([this.getQuestionnaireListAtUrl(courseID, LEARN_QNR_LIST_ONGOING), this.getQuestionnaireListAtUrl(courseID, LEARN_QNR_LIST_ENDED)]).then((r) => r.flat());
	}
	async getQuestionnaireListAtUrl(courseID, url) {
		const json = await (await this.#fetchWithToken(url, {
			method: "POST",
			body: LEARN_PAGE_LIST_FORM_DATA(courseID)
		})).json();
		if (json.result !== "success") throw new ApiError("invalid response", json);
		const result = json.object?.aaData ?? [];
		return Promise.all(result.map(async (e) => {
			const type = QNR_TYPE_MAP.get(e.wjlx) ?? "wj";
			return {
				id: e.wjid,
				type,
				title: decodeHTML(e.wjbt),
				startTime: new Date(e.kssj),
				endTime: new Date(e.jssj),
				uploadTime: new Date(e.scsj),
				uploaderId: e.scr,
				uploaderName: e.scrxm,
				submitTime: e.tjsj ? new Date(e.tjsj) : void 0,
				isFavorite: e.sfsc === YES,
				comment: e.bznr ?? void 0,
				url: LEARN_QNR_SUBMIT_PAGE(e.wlkcid, e.wjid, type),
				detail: await this.getQuestionnaireDetail(courseID, e.wjid)
			};
		}));
	}
	async getQuestionnaireDetail(courseID, qnrID) {
		return (await (await this.#fetchWithToken(LEARN_QNR_DETAIL, {
			method: "POST",
			body: LEARN_QNR_DETAIL_FORM(courseID, qnrID)
		})).json()).map((e) => ({
			id: e.wtid,
			index: Number(e.wtbh),
			type: e.type,
			required: e.require === YES,
			title: decodeHTML(e.wtbt),
			score: e.wtfz ? Number(e.wtfz) : void 0,
			options: e.list?.map((o) => ({
				id: o.xxid,
				index: Number(o.xxbh),
				title: decodeHTML(o.xxbt)
			}))
		}));
	}
	/**
	* Get all students（学生信息） of the specified course.
	*/
	async getStudentList(courseID) {
		const json = await (await this.#fetchWithToken(LEARN_STUDENT_LIST, {
			method: "POST",
			body: LEARN_STUDENT_LIST_FORM_DATA(courseID)
		})).json();
		if (json.result !== "success") throw new ApiError("invalid response", json);
		return (json.object?.aaData ?? []).map((q) => ({
			student_id: q.ryh,
			real_name: q.xm,
			gender: q.xbmc,
			class_name: q.bm,
			student_type: q.xslb,
			department: q.dwmc,
			phone_number: q.lxdhsj,
			email: q.email2,
			nationality: q.gbmc
		}));
	}
	/**
	* Add an item to favorites. (收藏)
	*/
	async addToFavorites(type, id) {
		const json = await (await this.#fetchWithToken(LEARN_FAVORITE_ADD(type, id))).json();
		if (json.result !== "success" || !json.msg?.endsWith?.("成功")) throw new ApiError("operation failed", json);
	}
	/**
	* Remove an item from favorites. (取消收藏)
	*/
	async removeFromFavorites(id) {
		const json = await (await this.#fetchWithToken(LEARN_FAVORITE_REMOVE(id))).json();
		if (json.result !== "success" || !json.msg?.endsWith?.("成功")) throw new ApiError("operation failed", json);
	}
	/**
	* Get favorites. (我的收藏)
	* If `courseID` or `type` is specified, only return favorites of that course or type.
	*/
	async getFavorites(courseID, type) {
		const json = await (await this.#fetchWithToken(LEARN_FAVORITE_LIST(type), {
			method: "POST",
			body: LEARN_PAGE_LIST_FORM_DATA(courseID)
		})).json();
		if (json.result !== "success") throw new ApiError("invalid response", json);
		return (json.object?.aaData ?? []).map((e) => {
			const type = CONTENT_TYPE_MAP_REVERSE.get(e.ywlx);
			if (!type) return;
			return {
				id: e.ywid,
				type,
				title: decodeHTML(e.ywbt),
				time: type === "discussion" || type === "question" ? new Date(e.tlsj) : new Date(e.ywsj),
				state: e.ywzt,
				extra: e.ywbz ?? void 0,
				semesterId: e.xnxq,
				courseId: e.wlkcid,
				pinned: e.sfzd === YES,
				pinnedTime: e.zdsj === null ? void 0 : new Date(e.zdsj),
				comment: e.bznr ?? void 0,
				addedTime: new Date(e.scsj),
				itemId: e.id
			};
		}).filter((x) => !!x);
	}
	/**
	* Pin a favorite item. (置顶)
	*/
	async pinFavoriteItem(id) {
		const json = await (await this.#fetchWithToken(LEARN_FAVORITE_PIN, {
			method: "POST",
			body: LEARN_FAVORITE_PIN_UNPIN_FORM_DATA(id)
		})).json();
		if (json.result !== "success") throw new ApiError("operation failed", json);
	}
	/**
	* Unpin a favorite item. (取消置顶)
	*/
	async unpinFavoriteItem(id) {
		const json = await (await this.#fetchWithToken(LEARN_FAVORITE_UNPIN, {
			method: "POST",
			body: LEARN_FAVORITE_PIN_UNPIN_FORM_DATA(id)
		})).json();
		if (json.result !== "success") throw new ApiError("operation failed", json);
	}
	/**
	* Set a comment. (备注)
	* Set an empty string to remove the comment.
	*/
	async setComment(type, id, content) {
		const json = await (await this.#fetchWithToken(LEARN_COMMENT_SET, {
			method: "POST",
			body: LEARN_COMMENT_SET_FORM_DATA(type, id, content)
		})).json();
		if (json.result !== "success" || !json.msg?.endsWith?.("成功")) throw new ApiError("operation failed", json);
	}
	/**
	* Get comments. (我的备注)
	* If `courseID` or `type` is specified, only return favorites of that course or type.
	*/
	async getComments(courseID, type) {
		const json = await (await this.#fetchWithToken(LEARN_COMMENT_LIST(type), {
			method: "POST",
			body: LEARN_PAGE_LIST_FORM_DATA(courseID)
		})).json();
		if (json.result !== "success") throw new ApiError("invalid response", json);
		return (json.object?.aaData ?? []).map((e) => {
			const type = CONTENT_TYPE_MAP_REVERSE.get(e.ywlx);
			if (!type) return;
			return {
				id: e.ywid,
				type,
				content: e.bt,
				contentHTML: decodeHTML(e.bznrstring),
				title: decodeHTML(e.ywbt),
				semesterId: e.xnxq,
				courseId: e.wlkcid,
				commentTime: new Date(e.cjsj),
				itemId: e.id
			};
		}).filter((x) => !!x);
	}
	async sortCourses(courseIDs) {
		const json = await (await this.#fetchWithToken(LEARN_SORT_COURSES, {
			method: "POST",
			body: JSON.stringify(courseIDs.map((id, index) => ({
				wlkcid: id,
				xh: index + 1
			}))),
			headers: { "Content-Type": "application/json" }
		})).json();
		if (json.result !== "success") throw new ApiError("operation failed", json);
	}
	async getHomeworkListAtUrl(courseID, url, status) {
		const json = await (await this.#fetchWithToken(url, {
			method: "POST",
			body: LEARN_PAGE_LIST_FORM_DATA(courseID)
		})).json();
		if (json.result !== "success") throw new ApiError("invalid response", json);
		const result = json.object?.aaData ?? [];
		let excellentHomeworkListByHomework = {};
		try {
			excellentHomeworkListByHomework = await this.getExcellentHomeworkListByHomework(courseID);
		} catch {}
		return Promise.all(result.map((h) => ({
			id: h.xszyid,
			studentHomeworkId: h.xszyid,
			baseId: h.zyid,
			title: decodeHTML(h.bt),
			url: LEARN_HOMEWORK_PAGE(h.wlkcid, h.xszyid),
			deadline: new Date(h.jzsj),
			lateSubmissionDeadline: h.bjjzsj ? new Date(h.bjjzsj) : void 0,
			isLateSubmission: h.sfbj === YES,
			completionType: h.zywcfs,
			submissionType: h.zytjfs,
			submitUrl: LEARN_HOMEWORK_SUBMIT_PAGE(h.wlkcid, h.xszyid),
			submitTime: h.scsj === null ? void 0 : new Date(h.scsj),
			grade: h.cj === null ? void 0 : h.cj,
			gradeLevel: GRADE_LEVEL_MAP.get(h.cj),
			graderName: trimAndDecode(h.jsm),
			gradeContent: trimAndDecode(h.pynr),
			gradeTime: h.pysj === null ? void 0 : new Date(h.pysj),
			isFavorite: h.sfsc === YES,
			favoriteTime: h.scsj === null || h.sfsc !== YES ? void 0 : new Date(h.scsj),
			comment: h.bznr ?? void 0,
			excellentHomeworkList: excellentHomeworkListByHomework[h.zyid],
			...status
		})).map(async (h) => ({
			...h,
			...await this.parseHomeworkAtUrl(h.url),
			...await this.getHomeworkDetail(h.baseId)
		})));
	}
	async getExcellentHomeworkListByHomework(courseID) {
		const json = await (await this.#fetchWithToken(LEARN_HOMEWORK_LIST_EXCELLENT, {
			method: "POST",
			body: LEARN_PAGE_LIST_FORM_DATA(courseID)
		})).json();
		if (json.result !== "success") throw new ApiError("invalid response", json);
		const result = json.object?.aaData ?? [];
		return (await Promise.all(result.map((h) => ({
			id: h.xszyid,
			baseId: h.zyid,
			title: decodeHTML(h.bt),
			url: LEARN_HOMEWORK_EXCELLENT_PAGE(h.wlkcid, h.xszyid),
			completionType: h.zywcfs,
			author: {
				id: h.cy?.split(" ")?.[0],
				name: h.cy?.split(" ")?.[1],
				anonymous: h.sfzm === YES
			}
		})).map(async (h) => ({
			...h,
			...await this.parseHomeworkAtUrl(h.url),
			...await this.getHomeworkDetail(h.baseId)
		})))).reduce((acc, cur) => {
			if (!acc[cur.baseId]) acc[cur.baseId] = [];
			acc[cur.baseId].push(cur);
			return acc;
		}, {});
	}
	async parseNotificationDetail(courseID, id, courseType, attachmentName) {
		const response = await this.#fetchWithToken(LEARN_NOTIFICATION_DETAIL(courseID, id, courseType));
		const result = $(await response.text());
		let path;
		if (courseType === "student") path = result(".ml-10").attr("href");
		else path = result("#wjid").attr("href");
		const size = trimAndDecode(result("div#attachment > div.fl > span[class^=\"color\"]").first().text());
		const attachmentId = new URLSearchParams(path.split("?").slice(-1)[0]).get("wjid");
		if (!path.startsWith("https://learn.tsinghua.edu.cn")) path = LEARN_PREFIX + path;
		return { attachment: {
			name: attachmentName,
			id: attachmentId,
			downloadUrl: path,
			previewUrl: LEARN_FILE_PREVIEW("notification", attachmentId, courseType, this.previewFirstPage),
			size
		} };
	}
	async parseHomeworkAtUrl(url) {
		const response = await this.#fetchWithToken(url);
		const result = $(await response.text());
		const fileDivs = result("div.list.fujian.clearfix");
		return {
			description: trimAndDefine(result("div.list.calendar.clearfix > div.fl.right > div.c55").slice(0, 1).html()),
			answerContent: trimAndDefine(result("div.list.calendar.clearfix > div.fl.right > div.c55").slice(1, 2).html()),
			submittedContent: trimAndDefine($(result("div.boxbox").slice(1, 2).toArray())("div.right").slice(2, 3).html()),
			attachment: this.parseHomeworkFile(fileDivs[0]),
			answerAttachment: this.parseHomeworkFile(fileDivs[1]),
			submittedAttachment: this.parseHomeworkFile(fileDivs[2]),
			gradeAttachment: this.parseHomeworkFile(fileDivs[3])
		};
	}
	async getHomeworkDetail(baseId) {
		const json = await (await this.#fetchWithToken(LEARN_HOMEWORK_DETAIL, {
			method: "POST",
			body: LEARN_HOMEWORK_DETAIL_FORM_DATA(baseId)
		})).json();
		if (json.result !== "success") throw new ApiError("invalid response", json);
		return { description: trimAndDecode(json.msg) };
	}
	parseHomeworkFile(fileDiv) {
		const fileNode = $(fileDiv)(".ftitle").children("a")[0] ?? $(fileDiv)(".fl").children("a")[0];
		if (fileNode !== void 0) {
			const size = trimAndDecode($(fileDiv)(".fl > span[class^=\"color\"]").first().text());
			const params = new URLSearchParams(fileNode.attribs.href.split("?").slice(-1)[0]);
			const attachmentId = params.get("fileId");
			let downloadUrl = LEARN_PREFIX + fileNode.attribs.href;
			if (params.has("downloadUrl")) downloadUrl = LEARN_PREFIX + params.get("downloadUrl");
			return {
				id: attachmentId,
				name: fileNode.children[0].data,
				downloadUrl,
				previewUrl: LEARN_FILE_PREVIEW("homework", attachmentId, "student", this.previewFirstPage),
				size
			};
		} else return;
	}
	parseDiscussionBase(d) {
		return {
			id: d.id,
			title: decodeHTML(d.bt),
			publisherName: d.fbrxm,
			publishTime: new Date(d.fbsj),
			lastReplyTime: new Date(d.zhhfsj),
			lastReplierName: d.zhhfrxm,
			visitCount: d.djs ?? 0,
			replyCount: d.hfcs,
			isFavorite: d.sfsc === YES,
			comment: d.bznr ?? void 0
		};
	}
	async submitHomework(id, content = "", attachment, removeAttachment = false) {
		const json = await (await this.#fetchWithToken(LEARN_HOMEWORK_SUBMIT, {
			method: "POST",
			body: LEARN_HOMEWORK_SUBMIT_FORM_DATA(id, content, attachment, removeAttachment)
		})).json();
		if (json.result !== "success") throw new ApiError("operation failed", json);
	}
	async setLanguage(lang) {
		await this.#fetchWithToken(LEARN_WEBSITE_LANGUAGE(lang), { method: "POST" });
		this.#lang = lang;
	}
	getCurrentLanguage() {
		return this.#lang;
	}
};
export { ApiError, ContentType, CourseType, FailReason, HomeworkCompletionType, HomeworkGradeLevel, HomeworkSubmissionType, ID_LOGIN, ID_LOGIN_CHECK, ID_LOGIN_CHECK_SINGLE, ID_LOGOUT, ID_PREFIX, LEARN_AUTH_ROAM, LEARN_COMMENT_LIST, LEARN_COMMENT_SET, LEARN_COMMENT_SET_FORM_DATA, LEARN_COURSE_LIST, LEARN_COURSE_PAGE, LEARN_COURSE_TIME_LOCATION, LEARN_CURRENT_SEMESTER, LEARN_DISCUSSION_BOARD_LIST, LEARN_DISCUSSION_BOARD_LIST_FORM_DATA, LEARN_DISCUSSION_DETAIL, LEARN_DISCUSSION_LIST, LEARN_FAVORITE_ADD, LEARN_FAVORITE_LIST, LEARN_FAVORITE_PIN, LEARN_FAVORITE_PIN_UNPIN_FORM_DATA, LEARN_FAVORITE_REMOVE, LEARN_FAVORITE_UNPIN, LEARN_FILE_CATEGORY_LIST, LEARN_FILE_DOWNLOAD, LEARN_FILE_LIST, LEARN_FILE_LIST_BY_CATEGORY_STUDENT, LEARN_FILE_LIST_BY_CATEGORY_TEACHER, LEARN_FILE_LIST_BY_CATEGORY_TEACHER_FORM_DATA, LEARN_FILE_PREVIEW, LEARN_HOMEPAGE, LEARN_HOMEWORK_DETAIL, LEARN_HOMEWORK_DETAIL_FORM_DATA, LEARN_HOMEWORK_DETAIL_TEACHER, LEARN_HOMEWORK_DOWNLOAD, LEARN_HOMEWORK_EXCELLENT_PAGE, LEARN_HOMEWORK_LIST_EXCELLENT, LEARN_HOMEWORK_LIST_GRADED, LEARN_HOMEWORK_LIST_NEW, LEARN_HOMEWORK_LIST_SOURCE, LEARN_HOMEWORK_LIST_SUBMITTED, LEARN_HOMEWORK_LIST_TEACHER, LEARN_HOMEWORK_PAGE, LEARN_HOMEWORK_SUBMIT, LEARN_HOMEWORK_SUBMIT_FORM_DATA, LEARN_HOMEWORK_SUBMIT_PAGE, LEARN_LOGOUT, LEARN_NOTIFICATION_DETAIL, LEARN_NOTIFICATION_EDIT, LEARN_NOTIFICATION_LIST, LEARN_PAGE_LIST_FORM_DATA, LEARN_PREFIX, LEARN_QNR_DETAIL, LEARN_QNR_DETAIL_FORM, LEARN_QNR_LIST_ENDED, LEARN_QNR_LIST_ONGOING, LEARN_QNR_SUBMIT_PAGE, LEARN_QUESTION_DETAIL, LEARN_QUESTION_LIST_ANSWERED, LEARN_SEMESTER_LIST, LEARN_SORT_COURSES, LEARN_STUDENT_COURSE_LIST_PAGE, LEARN_STUDENT_LIST, LEARN_STUDENT_LIST_FORM_DATA, LEARN_WEBSITE_LANGUAGE, Language, Learn2018Helper, QuestionnaireDetailType, QuestionnaireType, REGISTRAR_AUTH, REGISTRAR_CALENDAR, REGISTRAR_PREFIX, REGISTRAR_TICKET, REGISTRAR_TICKET_FORM_DATA, SemesterType, WebsiteShowLanguage, addCSRFTokenToUrl };
