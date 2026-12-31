package com.fluxa.connector.ui

import com.fluxa.connector.data.repository.MockConnectorRepository
import com.fluxa.connector.domain.model.ConnectionStatus
import com.fluxa.connector.domain.model.JobState
import com.fluxa.connector.ui.components.NavigationTab
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.*
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class ConnectorViewModelTest {

    private val testDispatcher = StandardTestDispatcher()
    private lateinit var repository: MockConnectorRepository
    private lateinit var viewModel: ConnectorViewModel

    @Before
    fun setUp() {
        Dispatchers.setMain(testDispatcher)
        repository = MockConnectorRepository(TestScope(testDispatcher))
        viewModel = ConnectorViewModel(repository)
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    @Test
    fun `initial state has connected demo workspace and dashboard tab selected`() = runTest {
        testScheduler.advanceUntilIdle()
        val state = viewModel.uiState.value
        assertEquals(ConnectionStatus.CONNECTED, state.connectionStatus)
        assertEquals(NavigationTab.DASHBOARD, state.currentTab)
        assertTrue(state.printers.isNotEmpty())
        assertTrue(state.jobs.isNotEmpty())
    }

    @Test
    fun `selectTab updates currentTab in uiState`() {
        viewModel.selectTab(NavigationTab.JOBS)
        assertEquals(NavigationTab.JOBS, viewModel.uiState.value.currentTab)

        viewModel.selectTab(NavigationTab.DEVICES)
        assertEquals(NavigationTab.DEVICES, viewModel.uiState.value.currentTab)

        viewModel.selectTab(NavigationTab.ACTIVITY)
        assertEquals(NavigationTab.ACTIVITY, viewModel.uiState.value.currentTab)

        viewModel.selectTab(NavigationTab.SETTINGS)
        assertEquals(NavigationTab.SETTINGS, viewModel.uiState.value.currentTab)
    }

    @Test
    fun `pairWorkspace with valid token transitions to connected`() = runTest {
        viewModel.unpairWorkspace()
        testScheduler.advanceUntilIdle()
        assertEquals(ConnectionStatus.UNPAIRED, viewModel.uiState.value.connectionStatus)

        viewModel.pairWorkspace("FLX-TOK-8891-PRN", "https://fluxa16.vercel.app")
        testScheduler.advanceTimeBy(1500)
        testScheduler.advanceUntilIdle()

        val state = viewModel.uiState.value
        assertEquals(ConnectionStatus.CONNECTED, state.connectionStatus)
        assertFalse(state.isPairingLoading)
        assertNull(state.pairingErrorMessage)
        assertEquals("Central Apex Print Shop", state.connectorInfo.organizationName)
    }

    @Test
    fun `pairWorkspace with invalid short token shows error`() = runTest {
        viewModel.unpairWorkspace()
        testScheduler.advanceUntilIdle()
        viewModel.pairWorkspace("bad", "https://fluxa16.vercel.app")
        testScheduler.advanceTimeBy(1500)
        testScheduler.advanceUntilIdle()

        val state = viewModel.uiState.value
        assertEquals(ConnectionStatus.UNPAIRED, state.connectionStatus)
        assertFalse(state.isPairingLoading)
        assertNotNull(state.pairingErrorMessage)
    }

    @Test
    fun `unpairWorkspace sets status to UNPAIRED`() = runTest {
        viewModel.unpairWorkspace()
        testScheduler.advanceUntilIdle()
        assertEquals(ConnectionStatus.UNPAIRED, viewModel.uiState.value.connectionStatus)
    }

    @Test
    fun `triggerTestPrint adds job and updates progress`() = runTest {
        testScheduler.advanceUntilIdle()
        val initialJobCount = viewModel.uiState.value.jobs.size
        viewModel.triggerTestPrint()
        testScheduler.advanceUntilIdle()

        assertEquals(initialJobCount + 1, viewModel.uiState.value.jobs.size)
        val addedJob = viewModel.uiState.value.jobs.first()
        assertTrue(addedJob.title.contains("Test_Page"))

        testScheduler.advanceTimeBy(3500)
        testScheduler.advanceUntilIdle()

        val completedJob = viewModel.uiState.value.jobs.first()
        assertTrue(completedJob.state == JobState.READY || completedJob.state == JobState.COMPLETED)
        assertEquals(1f, completedJob.progress, 0.01f)
    }

    @Test
    fun `printJob triggers print and updates snackbar`() = runTest {
        testScheduler.advanceUntilIdle()
        val targetJob = viewModel.uiState.value.jobs.first()
        viewModel.printJob(targetJob.id)
        testScheduler.advanceUntilIdle()

        val state = viewModel.uiState.value
        assertNotNull(state.snackbarMessage)
        assertTrue(state.snackbarMessage!!.contains(targetJob.id))
        assertTrue(state.snackbarMessage!!.contains("Dispatched print job"))
    }

    @Test
    fun `printJob with invalid jobId shows error snackbar`() = runTest {
        testScheduler.advanceUntilIdle()
        viewModel.printJob("non_existent_job_id")
        testScheduler.advanceUntilIdle()

        val state = viewModel.uiState.value
        assertNotNull(state.snackbarMessage)
        assertTrue(state.snackbarMessage!!.contains("Print failed"))
    }

    @Test
    fun `setUseSystemPrintService toggles uiState and updates snackbar`() = runTest {
        testScheduler.advanceUntilIdle()
        assertFalse(viewModel.uiState.value.useSystemPrintService)

        viewModel.setUseSystemPrintService(true)
        testScheduler.advanceUntilIdle()

        val enabledState = viewModel.uiState.value
        assertTrue(enabledState.useSystemPrintService)
        assertTrue(enabledState.snackbarMessage?.contains("Android Print Service fallback enabled") == true)

        viewModel.setUseSystemPrintService(false)
        testScheduler.advanceUntilIdle()
        assertFalse(viewModel.uiState.value.useSystemPrintService)
    }
}
