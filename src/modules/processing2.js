import {
    calcResize,
    loadVideo,
    getCanvas,
    emitEvent,
    requestIdleCB,
    canvToBlob,
} from "./helpers";
import { removeBlurryStart } from "./style";
import { STATUSES } from "../constants.js";

const FRAME_RATE = 1000 / 25; // 25 fps (upper bound, on fast machines)
// After each frame, wait DETECTION_BACKOFF times as long as that detection took before
// sending the next one. Fast (GPU) detection keeps the full frame rate, but on slow
// machines (e.g. no GPU / software WebGL) the detector is no longer busy 100% of the time.
const DETECTION_BACKOFF = 3;
// how often to re-check a video that is paused-in-place, off-screen, or in a background tab
const IDLE_CHECK_INTERVAL = 500;
// a result for a frame this many seconds older than the current playback position is "stale"
const STALE_RESULT_SECONDS = 0.5;

// threshold for number of consecutive frames that need to be positive for the image to be considered positive
const POSITIVE_THRESHOLD = 1; //at 25 fps, this is 0.04 seconds of consecutive positive detections
// threshold for number of consecutive frames that need to be negative for the image to be considered negative
const NEGATIVE_THRESHOLD = 3; //at 25 fps, this is 0.12 seconds of consecutive negative detections
/**
 * Object containing the possible results of image processing.
 * @typedef {Object} RESULTS
 * @property {string} CLEAR - Indicates that the image is clear and safe to display.
 * @property {string} NSFW - Indicates that the image contains NSFW content and should be blurred.
 * @property {string} FACE - Indicates that the image contains a face and should be blurred.
 * @property {string} ERROR - Indicates that an error occurred during processing.
 */
const RESULTS = {
    CLEAR: "CLEAR",
    NSFW: "NSFW",
    FACE: "FACE",
    ERROR: "ERROR",
};

let activeFrame = false;
let canv, ctx;

// tracks which videos are actually inside the viewport, so frames of off-screen
// (or display:none / detached) videos aren't sent for detection
const viewportObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
        entry.target.HBinViewport = entry.isIntersecting;
    });
});

const isVideoVisible = (video) =>
    !document.hidden && video.HBinViewport !== false; // unknown (not reported yet) counts as visible

const processImage = (node, STATUSES) => {
    try {
        node.dataset.HBstatus = STATUSES.PROCESSING;
        chrome.runtime.sendMessage(
            {
                type: "imageDetection",
                image: {
                    src: node.src,
                    width: node.width || node.naturalWidth,
                    height: node.height || node.naturalHeight,
                },
            },
            (response) => {
                // console.log("HB== handleElementProcessing", response, node)
                removeBlurryStart(node);
                if (response.type === "error") {
                    console.warn("HB==Error while processing image", response);
                    node.dataset.HBstatus = STATUSES.ERROR;
                    return;
                }
                if (response === "face" || response === "nsfw") {
                    node.dataset.HBstatus = STATUSES.PROCESSED;
                    node.classList.add("hb-blur");
                    node.dataset.HBresult = response;
                } else if (response == false) {
                    node.dataset.HBstatus = STATUSES.PROCESSED;
                    node.classList.remove("hb-blur");
                    delete node.dataset.HBresult;
                } else {
                    console.warn(
                        "HB==Unknown response from processing image",
                        response
                    );
                    node.dataset.HBstatus = STATUSES.ERROR;
                }
            }
        );
    } catch (e) {
        console.log("HB==ERROR", e);
    }
};

const processFrame = async (video, { width, height }) => {
    if (!video || video.ended) {
        return;
    }
    return new Promise(async (resolve, reject) => {
        try {
            // the canvas is shared by all videos on the page; size it for this one
            if (canv.width !== width || canv.height !== height) {
                canv.width = width;
                canv.height = height;
            }
            ctx.drawImage(video, 0, 0, width, height);

            const blob = await canvToBlob(canv, {
                type: "image/jpeg",
                quality: 0.6,
            });
            let data = URL.createObjectURL(blob);
            chrome.runtime.sendMessage(
                {
                    type: "videoDetection",
                    frame: {
                        data: data,
                        timestamp: video.currentTime,
                    },
                },
                (response) => {
                    // revoke the object url to free up memory
                    URL.revokeObjectURL(data);
                    resolve(response);
                }
            );
        } catch (e) {
            reject(e);
        }
    });
};

const scheduleNextFrame = (video, dimensions, delay) => {
    clearTimeout(video.HBtimeoutId);
    video.HBtimeoutId = setTimeout(
        () => videoDetectionLoop(video, dimensions),
        delay
    );
};

const stopVideoDetection = (video) => {
    clearTimeout(video.HBtimeoutId);
    viewportObserver.unobserve(video);
};

const videoDetectionLoop = (video, { width, height }) => {
    if (video.dataset.HBerrored > 10) {
        stopVideoDetection(video);
        video.removeAttribute("crossorigin");
        return;
    }

    // removed from the page: stop, and let the mutation observer pick it up again if it comes back
    if (!video.isConnected) {
        stopVideoDetection(video);
        delete video.dataset.HBstatus;
        return;
    }

    if (video.dataset.HBstatus === STATUSES.DISABLED) {
        video.classList.remove("hb-blur");
    }

    // nothing to analyse until it plays again (addEventListener so the site's own onplay isn't overwritten)
    if (video.paused || video.ended) {
        if (!video.HBwaitingForPlay) {
            video.HBwaitingForPlay = true;
            video.addEventListener(
                "play",
                () => {
                    video.HBwaitingForPlay = false;
                    scheduleNextFrame(video, { width, height }, 0);
                },
                { once: true }
            );
        }
        return;
    }

    // disabled by the user, off-screen, or in a background tab: check again later, cheaply
    if (
        video.dataset.HBstatus === STATUSES.DISABLED ||
        !isVideoVisible(video)
    ) {
        scheduleNextFrame(video, { width, height }, IDLE_CHECK_INTERVAL);
        return;
    }

    // another video on this page has a frame in flight
    if (activeFrame) {
        scheduleNextFrame(video, { width, height }, FRAME_RATE);
        return;
    }

    activeFrame = true;
    const startedAt = performance.now();
    processFrame(video, { width, height })
        .then(({ result, timestamp }) => {
            if (result === "error") {
                throw new Error("HB==Error from processFrame");
            }

            // if frame was skipped, don't process it
            if (result === "skipped") {
                return;
            }

            // discard results that are out of date for reasons other than the detection
            // time itself (e.g. the user seeked forward). Comparing against a fixed 0.5s
            // meant that on slow machines *every* result was discarded, so videos were
            // analysed constantly but never blurred/unblurred. Results that would blur
            // are always applied, to stay on the safe side.
            const detectionDelay =
                ((performance.now() - startedAt) / 1000) *
                (video.playbackRate || 1);
            const isPositive = result === "nsfw" || result === "face";
            if (
                video.currentTime - timestamp >
                    STALE_RESULT_SECONDS + detectionDelay &&
                !isPositive
            ) {
                return;
            }

            processVideoDetections(result, video);
        })
        .catch((error) => {
            console.log("HB==Video detection loop error", error, video);
            video.dataset.HBerrored =
                parseInt(video.dataset.HBerrored ?? 0) + 1;
        })
        .finally(() => {
            activeFrame = false;
            const detectionTime = performance.now() - startedAt;
            scheduleNextFrame(
                video,
                { width, height },
                Math.max(FRAME_RATE, detectionTime * DETECTION_BACKOFF)
            );
        });
};
const processVideo = async (node) => {
    try {
        node.dataset.HBstatus = STATUSES.LOADING;
        await loadVideo(node);
        node.dataset.HBstatus = STATUSES.PROCESSING;
        const { newWidth, newHeight } = calcResize(
            node.videoWidth ?? node.clientWidth,
            node.videoHeight ?? node.clientHeight,
            "video"
        );
        if (!canv) {
            canv = getCanvas(newWidth, newHeight, true);
            ctx = canv.getContext("2d", {
                alpha: false,
                willReadFrequently: true,
            });
        }
        // set the width and height of the video
        node.width = newWidth;
        node.height = newHeight;

        if (canv.width !== newWidth || canv.height !== newHeight) {
            canv.width = newWidth;
            canv.height = newHeight;
        }

        removeBlurryStart(node);

        viewportObserver.observe(node);

        // start the video detection loop but don't block the main thread
        requestIdleCB(() => {
            videoDetectionLoop(node, { width: newWidth, height: newHeight });
        });
    } catch (e) {
        console.log("HB== processVideo error", e);
    }
};

const processVideoDetections = (result, video) => {
    const prevResult = video.dataset.HBresult;
    const isPrevResultClear = prevResult === RESULTS.CLEAR || !prevResult;
    const currentPositiveCount = parseInt(video.HBpositiveCount ?? 0);
    const currentNegativeCount = parseInt(video.HBnegativeCount ?? 0);
    let shouldBlur = null;

    if (result === "nsfw") {
        video.dataset.HBresult = RESULTS.NSFW;
        video.HBpositiveCount = currentPositiveCount + !isPrevResultClear;
        video.HBnegativeCount = 0;
        // if the positive count is greater than the threshold (i.e it's not a momentary blip), add the blur
        if (currentPositiveCount + !isPrevResultClear >= POSITIVE_THRESHOLD) {
            // video.pause()
            shouldBlur = true;
            video.HBpositiveCount = 0;
        }
    } else if (result === "face") {
        video.dataset.HBresult = RESULTS.FACE;
        video.HBpositiveCount = currentPositiveCount + !isPrevResultClear;
        video.HBnegativeCount = 0;
        // if the positive count is greater than the threshold (i.e it's not a momentary blip), add the blur
        if (currentPositiveCount + !isPrevResultClear >= POSITIVE_THRESHOLD) {
            // video.pause()
            shouldBlur = true;
            video.HBpositiveCount = 0;
        }
    } else {
        video.dataset.HBresult = RESULTS.CLEAR;
        video.HBnegativeCount = currentNegativeCount + isPrevResultClear;
        video.HBpositiveCount = 0;
        // if the negative count is greater than the threshold (i.e it's not a momentary blip), remove the blur
        if (currentNegativeCount + isPrevResultClear >= NEGATIVE_THRESHOLD) {
            shouldBlur = false;
            video.HBnegativeCount = 0;
        }
    }

    if (shouldBlur !== null) {
        shouldBlur
            ? video.classList.add("hb-blur")
            : video.classList.remove("hb-blur");
    }
};
export { processImage, processVideo };
