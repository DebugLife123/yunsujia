package com.decoration.design;

import com.decoration.shared.api.BusinessApiException;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

@Component
@ConditionalOnProperty(prefix = "app.ai-studio", name = "enabled", havingValue = "true")
class AiStudioGenerationWorker {
    private static final Logger LOG = LoggerFactory.getLogger(AiStudioGenerationWorker.class);
    private final ExecutorService executor = Executors.newSingleThreadExecutor(
            Thread.ofPlatform().name("ai-studio-generation").factory());
    private final AiStudioGenerationJobs jobs;
    private final AiStudioGenerationService generation;
    private final ObjectMapper mapper;
    private Future<?> current;
    private volatile AiStudioGenerationJobs.Work running;

    AiStudioGenerationWorker(AiStudioGenerationJobs jobs, AiStudioGenerationService generation, ObjectMapper mapper) {
        this.jobs = jobs;
        this.generation = generation;
        this.mapper = mapper;
    }

    @Scheduled(fixedDelayString = "${app.ai-studio.generation-worker-delay-ms:1500}", initialDelay = 1500)
    synchronized void dispatch() {
        if (current == null || current.isDone()) current = executor.submit(this::processNext);
    }

    @Scheduled(fixedDelay = 15_000)
    void checkLeases() {
        var work = running;
        if (work != null) jobs.renew(work);
        jobs.expireInterruptedJobs();
    }

    private void processNext() {
        try {
            var work = jobs.claim();
            if (work == null) return;
            running = work;
            try {
                var submission = mapper.readValue(work.payload(), AiStudioGenerationJobs.Submission.class);
                jobs.complete(work, submission, generation.generate(submission.request()));
            } catch (BusinessApiException exception) {
                jobs.fail(work, exception.getMessage());
            } catch (Exception exception) {
                LOG.error("AI Studio generation job {} could not complete ({})", work.id(), exception.getClass().getSimpleName());
                jobs.fail(work, "生成任务未完成，请重试生成。");
            } finally {
                running = null;
            }
        } catch (RuntimeException exception) {
            LOG.error("AI Studio generation queue could not be processed ({})", exception.getClass().getSimpleName());
        }
    }

    @PreDestroy
    void stop() {
        executor.shutdownNow();
    }
}
